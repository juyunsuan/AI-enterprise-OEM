import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InsightCollector, subscriptionDue } from '../src/collector.ts'
import type { LlmRunner } from '../src/llm.ts'
import { InsightStore } from '../src/store.ts'
import type { InsightSettings, InsightSubscription } from '../src/types.ts'

const NOW = Date.parse('2026-12-02T12:00:00.000Z')
const settings: InsightSettings = {
  parserSelection: null,
  collectionEnabled: true,
  autoCollectEnabled: true,
  maxItemsPerRun: 10,
}

let root = ''
let store: InsightStore | null = null

function llmStub (): LlmRunner {
  return {
    catalog: async () => ({ providers: [], defaultSelection: null }),
    selection: () => ({ provider: 'test', model: 'test' }),
    complete: async () => '',
    json: async () => [{
      title: '针织开衫',
      url: 'https://shop.example/1',
      platform: 'custom',
      price: '199',
      sales: '1.2万',
      elementTags: ['针织', '秋冬'],
      colors: ['黑色'],
    }],
  }
}

function collector (): InsightCollector {
  if (!store) throw new Error('store missing')
  return new InsightCollector({
    web: {
      fetch: async () => ({
        statusCode: 200,
        truncated: false,
        body: { kind: 'html', content: `<html><body>${'公开商品列表内容 '.repeat(10)}</body></html>` },
      }),
      search: async () => ({ sources: [] }),
    },
    llm: llmStub(),
    store,
    readSettings: () => settings,
  })
}

async function seed (): Promise<void> {
  if (!store) throw new Error('store missing')
  const now = new Date(NOW).toISOString()
  await store.mutate((db) => {
    db.sources.push({
      id: 1,
      name: '示例列表页',
      scope: 'trend',
      purpose: 'trend-element',
      kind: 'customSite',
      platform: 'custom',
      keyword: '',
      urlTemplate: 'https://example.com/list',
      siteUrl: '',
      pageObject: 'custom',
      loginRequired: false,
      status: 'active',
      note: '',
      createdAt: now,
      updatedAt: now,
    })
  })
}

function subscription (overrides: Partial<InsightSubscription> = {}): InsightSubscription {
  return {
    id: 1,
    name: '每日趋势',
    scope: 'trend',
    purpose: 'trend-element',
    sourceIds: [1],
    frequency: 'daily',
    status: 'active',
    lastRunAt: null,
    createdAt: new Date(NOW).toISOString(),
    updatedAt: new Date(NOW).toISOString(),
    ...overrides,
  }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'awbotdsh-insight-collector-'))
  store = new InsightStore(join(root, 'store.json'))
  await store.init()
  await seed()
})

afterEach(async () => {
  store = null
  await rm(root, { recursive: true, force: true })
})

describe('insight collector', () => {
  it('collects a public page, extracts products, and dedupes the next run', async () => {
    const service = collector()
    const first = await service.collectNow({ scope: 'trend' })
    expect(first.inserted).toBe(1)
    expect(first.failed).toBe(0)
    const second = await service.collectNow({ scope: 'trend' })
    expect(second.inserted).toBe(0)
    const snapshot = store?.snapshot()
    const runs = snapshot?.runs ?? []
    expect(snapshot?.products).toHaveLength(1)
    expect(snapshot?.products[0]?.colors).toEqual(['黑色'])
    expect(runs[runs.length - 1]?.skipped).toBe(1)
  })

  it('runs due subscriptions on tick and records lastRunAt', async () => {
    if (!store) throw new Error('store missing')
    await store.mutate((db) => { db.subscriptions.push(subscription()) })
    const service = collector()
    await service.tick(NOW)
    const snapshot = store.snapshot()
    expect(snapshot.products).toHaveLength(1)
    expect(snapshot.subscriptions[0]?.lastRunAt).toBe(new Date(NOW).toISOString())
    expect(snapshot.runs[0]?.mode).toBe('manual')
  })

  it('aborts in-flight collection when the plugin is disposed', async () => {
    if (!store) throw new Error('store missing')
    let aborted = false
    let markStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const pending = new InsightCollector({
      web: {
        fetch: async (_request, signal) => new Promise((resolve) => {
          markStarted?.()
          const finish = (): void => {
            aborted = true
            resolve({ statusCode: 200, truncated: false, body: { kind: 'text', content: '' } })
          }
          if (signal?.aborted) finish()
          else signal?.addEventListener('abort', finish, { once: true })
        }),
        search: async () => ({ sources: [] }),
      },
      llm: llmStub(),
      store,
      readSettings: () => settings,
    })
    const running = pending.collectNow({ scope: 'trend' })
    await started
    pending.dispose()
    const result = await running
    expect(aborted).toBe(true)
    expect(result.runs[0]?.status).toBe('FAILED')
  })

  it('computes subscription due windows without running manual or paused plans', () => {
    expect(subscriptionDue(subscription({ frequency: 'daily', lastRunAt: new Date(NOW - 25 * 3_600_000).toISOString() }), NOW)).toBe(true)
    expect(subscriptionDue(subscription({ frequency: 'daily', lastRunAt: new Date(NOW - 3_600_000).toISOString() }), NOW)).toBe(false)
    expect(subscriptionDue(subscription({ frequency: 'weekly', lastRunAt: new Date(NOW - 6 * 86_400_000).toISOString() }), NOW)).toBe(false)
    expect(subscriptionDue(subscription({ frequency: 'manual' }), NOW)).toBe(false)
    expect(subscriptionDue(subscription({ status: 'paused' }), NOW)).toBe(false)
  })
})

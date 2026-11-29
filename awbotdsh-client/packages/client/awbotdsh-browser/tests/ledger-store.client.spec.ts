import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, describe, expect, it } from 'vitest'
import { createFileLedgerStore, LEDGER_FILE_NAME } from '../src/gateway/ledger-store.ts'
import type { LedgerState } from '../src/gateway/ledger.ts'

async function dir(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'awbotdsh-ledger-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return root
}

const state = (conversationId: string, count = 2): LedgerState => ({
  conversationId,
  contextKey: 'ctx1',
  sentKeys: Array.from({ length: count }, (_unused, index) => 'k' + String(index)),
  updatedAt: 1_700_000_000_000,
})

describe('文件账本', () => {
  it('保存后新实例能读回', async () => {
    const root = await dir()
    const store = createFileLedgerStore(root)
    await store.save('web-deepseek|abc', state('c1'))
    const reopened = createFileLedgerStore(root)
    expect(await reopened.load('web-deepseek|abc')).toEqual(state('c1'))
    expect(await reopened.load('其它键')).toBeUndefined()
  })

  it('落盘是合法 JSON 文本，键名原样保留', async () => {
    const root = await dir()
    const store = createFileLedgerStore(root)
    await store.save('web-deepseek|abc', state('c1'))
    const raw = await readFile(join(root, LEDGER_FILE_NAME), 'utf8')
    expect(JSON.parse(raw)).toHaveProperty('web-deepseek|abc')
  })

  it('别的实例改了文件后能读到新内容（不留陈旧缓存）', async () => {
    const root = await dir()
    const reader = createFileLedgerStore(root)
    const writer = createFileLedgerStore(root)
    expect(await reader.load('a|1')).toBeUndefined()
    await writer.save('a|1', state('c1'))
    expect(await reader.load('a|1')).toEqual(state('c1'))
  })

  it('损坏文件不抛错，读成空账本，下次保存自动修复', async () => {
    const root = await dir()
    await writeFile(join(root, LEDGER_FILE_NAME), '{ 这不是 JSON', 'utf8')
    const store = createFileLedgerStore(root)
    expect(await store.load('任何键')).toBeUndefined()
    await store.save('web-deepseek|abc', state('c2'))
    expect(await createFileLedgerStore(root).load('web-deepseek|abc')).toEqual(state('c2'))
  })

  it('单条结构不合法只丢那一条，不牵连其它键', async () => {
    const root = await dir()
    await writeFile(join(root, LEDGER_FILE_NAME), JSON.stringify({
      good: state('c1'),
      bad: { conversationId: 'x' },
    }), 'utf8')
    const store = createFileLedgerStore(root)
    expect(await store.load('good')).toEqual(state('c1'))
    expect(await store.load('bad')).toBeUndefined()
  })

  it('并发保存串行落盘，最后状态完整', async () => {
    const root = await dir()
    const store = createFileLedgerStore(root)
    await Promise.all([
      store.save('a|1', state('c1', 1)),
      store.save('b|2', state('c2', 2)),
      store.save('c|3', state('c3', 3)),
    ])
    const reopened = createFileLedgerStore(root)
    expect(await reopened.load('a|1')).toEqual(state('c1', 1))
    expect(await reopened.load('b|2')).toEqual(state('c2', 2))
    expect(await reopened.load('c|3')).toEqual(state('c3', 3))
  })
})

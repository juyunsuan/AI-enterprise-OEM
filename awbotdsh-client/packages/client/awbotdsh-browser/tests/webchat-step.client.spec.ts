import { afterEach, describe, expect, it, vi } from 'vitest'
import { STEP_RUNNER } from '../src/webchat/step.ts'

afterEach(() => vi.unstubAllGlobals())

describe('bounded page step results', () => {
  it('caps read arrays and per-item text before CDP serialization while retaining the exact count', async () => {
    const nodes = Array.from({ length: 150 }, () => ({
      innerText: '界'.repeat(30_000),
      querySelectorAll: () => [],
      closest: () => null,
    }))
    vi.stubGlobal('document', {
      querySelectorAll: (selector: string) => selector === '*' ? nodes : [],
      querySelector: () => null,
      title: 't'.repeat(1000),
    })
    vi.stubGlobal('location', { href: 'https://example.com/' + 'p'.repeat(5000) })
    const run = new Function('return (' + STEP_RUNNER + ')')()
    const result = await run({ op: 'read', selectors: ['*'], mode: 'all' })
    expect(result.count).toBe(150)
    expect(result.truncated).toBe(true)
    expect(result.values).toHaveLength(100)
    expect(result.values.every((value: string) => value.length === 20_000)).toBe(true)
    const snapshot = await run({ op: 'snapshot', selectors: [], maxElements: 1 })
    expect(snapshot.page.url.length).toBeLessThanOrEqual(2000)
    expect(snapshot.page.title.length).toBeLessThanOrEqual(300)
    expect(snapshot.page.text.length).toBeLessThanOrEqual(20_000)
  })

  it('bounds selector and action error text', async () => {
    vi.stubGlobal('document', { querySelectorAll: () => [], querySelector: () => null })
    const run = new Function('return (' + STEP_RUNNER + ')')()
    const result = await run({ op: 'click', selectors: ['x'.repeat(5000)] })
    expect(result.ok).toBe(false)
    expect(result.error.length).toBeLessThanOrEqual(500)
  })
})

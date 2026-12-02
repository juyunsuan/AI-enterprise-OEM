// oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call, typescript/no-unsafe-member-access
// oxlint-disable typescript/no-unsafe-return -- runtime modules are plain JavaScript.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { Store } from '../runtime/lib/storage.js'
// @ts-expect-error -- runtime JavaScript has no generated declarations.
import { LiveSignaling } from '../runtime/lib/live.js'

const cleanups: Array<() => void> = []
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup() })

function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'small-world-live-'))
  const store = new Store(dir)
  cleanups.push(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  const live = new LiveSignaling(store)
  live.start({ id: 'session-1', title: 'Hello' })
  return live
}

describe('direct P2P live signaling', () => {
  it('exchanges offer and answer only with joined peers', () => {
    const live = fixture()
    expect(live.status()).toMatchObject({ active: true, sessionId: 'session-1', topology: 'direct-p2p' })
    expect(() => live.poll('session-1', 'viewer12345')).toThrow('viewer has not joined')
    expect(() => live.send('session-1', 'viewer12345', 'host', 'offer', {})).toThrow('viewer has not joined')
    live.join('session-1', 'viewer12345')
    live.send('session-1', 'viewer12345', 'host', 'offer', { description: { type: 'offer' } })
    expect(live.poll('session-1', 'host').messages[0]).toMatchObject({ sender: 'viewer12345', kind: 'offer' })
    live.send('session-1', 'host', 'viewer12345', 'answer', { description: { type: 'answer' } })
    expect(live.poll('session-1', 'viewer12345').messages[0]).toMatchObject({ kind: 'answer' })
  })

  it('rejects viewer-to-viewer media signaling', () => {
    const live = fixture()
    live.join('session-1', 'viewer12345')
    live.join('session-1', 'viewer67890')
    expect(() => live.send('session-1', 'viewer12345', 'viewer67890', 'ice', {})).toThrow('viewer-to-viewer')
  })

  it('clears viewer state and rejects signals after stop', () => {
    const live = fixture()
    live.join('session-1', 'viewer12345')
    live.send('session-1', 'viewer12345', 'host', 'offer', {})
    live.stop('session-1')
    expect(live.status()).toMatchObject({ active: false, sessionId: null })
    expect(() => live.poll('session-1', 'host')).toThrow('直播已结束')
    expect(() => live.send('session-1', 'host', 'viewer12345', 'answer', {})).toThrow('直播已结束')
  })
})

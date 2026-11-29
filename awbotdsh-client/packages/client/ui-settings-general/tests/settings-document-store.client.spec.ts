import { describe, expect, it, vi } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-client-test-runtime'
import type { RemoteResult } from '@deepseek-ai/dsh-api-remotes/client'
import { SettingsDescribeMirror } from '@deepseek-ai/dsh-client-ui-settings/src/client/settings-mirror.ts'
import { SettingsDocumentStore } from '../src/client/settings-document-store.ts'

/** Store over a real mirror derived from the same scripted context. */
function derivedDocumentStore(remote: object) {
  const ctx = { remote } as never
  return new SettingsDocumentStore(ctx, new SettingsDescribeMirror(ctx))
}

function response(hasDocument = false) {
  return { ok: true, value: { writable: true, hasDocument, namespaces: [] } }
}

function preview(content = '- id: first\n'): RemoteResult<{ content: string; redacted: true }> {
  return { ok: true, value: { content, redacted: true } }
}

function describeFailed(message: string) {
  return { ok: false as const, error: new RemoteError('gateway/internal', message, {}) }
}

const initialState = { status: 'ready', opening: false, visible: false, content: null, error: null }

describe('SettingsDocumentStore', () => {
  it('loads provider metadata and reads a redacted document into the Client viewer', async () => {
    const describe = vi.fn(() => Promise.resolve(response(true)))
    const readDocument = vi.fn(() => Promise.resolve(preview()))
    const controller = derivedDocumentStore({ settings: { describe, readSettingsDocument: readDocument } })
    await controller.load()
    expect(controller.store.getSnapshot()).toEqual(initialState)
    await controller.open()
    expect(readDocument).toHaveBeenCalledWith()
    expect(controller.store.getSnapshot()).toEqual({
      status: 'ready', opening: false, visible: true, content: '- id: first\n', error: null,
    })
  })

  it('marks absent or failed metadata unavailable without reading anything', async () => {
    const readDocument = vi.fn(() => Promise.resolve(preview()))
    const absent = derivedDocumentStore({
      settings: { describe: () => Promise.resolve(response()), readSettingsDocument: readDocument },
    })
    await absent.load()
    await absent.open()
    expect(absent.store.getSnapshot().status).toBe('unavailable')
    expect(readDocument).not.toHaveBeenCalled()

    const failed = derivedDocumentStore({
      settings: { describe: () => Promise.reject(new Error('offline')), readSettingsDocument: readDocument },
    })
    await failed.load()
    expect(failed.store.getSnapshot()).toMatchObject({ status: 'unavailable', error: 'offline' })

    const rejected = derivedDocumentStore({
      settings: { describe: () => Promise.resolve(describeFailed('provider failed')), readSettingsDocument: readDocument },
    })
    await rejected.load()
    expect(rejected.store.getSnapshot()).toMatchObject({
      status: 'unavailable', error: 'provider failed',
    })
  })

  it('collapses concurrent open gestures and recovers after a failure', async () => {
    let resolveRead!: (response: RemoteResult<{ content: string; redacted: true }>) => void
    const readDocument = vi.fn(() => new Promise<RemoteResult<{ content: string; redacted: true }>>((resolve) => { resolveRead = resolve }))
    const controller = derivedDocumentStore({
      settings: { describe: () => Promise.resolve(response(true)), readSettingsDocument: readDocument },
    })
    await controller.load()
    const first = controller.open()
    const second = controller.open()
    expect(readDocument).toHaveBeenCalledOnce()
    resolveRead({ ok: false, error: new RemoteError('gateway/internal', 'unreadable', {}) })
    await Promise.all([first, second])
    expect(controller.store.getSnapshot()).toMatchObject({
      status: 'ready', opening: false, visible: true, content: null, error: 'unreadable',
    })
    readDocument.mockResolvedValueOnce(preview('redacted'))
    await controller.open()
    expect(controller.store.getSnapshot()).toMatchObject({ content: 'redacted', error: null })
  })

  it('ignores a read that settles after the viewer closes', async () => {
    const pending = Promise.withResolvers<RemoteResult<{ content: string; redacted: true }>>()
    const readDocument = vi.fn(() => pending.promise)
    const controller = derivedDocumentStore({
      settings: { describe: () => Promise.resolve(response(true)), readSettingsDocument: readDocument },
    })
    await controller.load()
    const opening = controller.open()
    controller.close()
    pending.resolve(preview('late secret-safe content'))
    await opening
    expect(controller.store.getSnapshot()).toEqual(initialState)
  })

  it('contains a rejected transport promise and allows retry', async () => {
    const readDocument = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(preview('recovered'))
    const controller = derivedDocumentStore({
      settings: { describe: () => Promise.resolve(response(true)), readSettingsDocument: readDocument },
    })
    await controller.load()
    await controller.open()
    expect(controller.store.getSnapshot()).toMatchObject({ opening: false, visible: true, error: 'offline' })
    await controller.open()
    expect(controller.store.getSnapshot()).toMatchObject({ content: 'recovered', error: null })
  })

  it('recovers availability via a mirror refresh after a failed first read', async () => {
    const ctx = {
      remote: {
        settings: {
          describe: vi.fn()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(response(true)),
          readSettingsDocument: vi.fn(() => Promise.resolve(preview())),
        },
      },
    } as never
    const mirror = new SettingsDescribeMirror(ctx)
    const controller = new SettingsDocumentStore(ctx, mirror)
    await controller.load()
    expect(controller.store.getSnapshot()).toMatchObject({ status: 'unavailable', error: 'offline' })
    await mirror.load()
    expect(controller.store.getSnapshot()).toEqual(initialState)
  })
})

// @vitest-environment jsdom
/**
 * 「用 AWBotDSH 打开」分发基座：桌面桥送来的路径按扩展名分发给登记的功能插件，
 * 未登记的扩展名在等待窗口后给出提示；处理器晚于路径到达时仍能认领。
 */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  apply, desktopOpenFilesBridge, dispatchPaths, extensionOfPath, UNHANDLED_NOTICE_DELAY_MS, type OpenWithHandler,
} from '../src/client/open-files/index.ts'

interface Facade {
  register(input: OpenWithHandler): () => void
  openPaths(paths: readonly string[]): Promise<void>
  supportedExtensions(): readonly string[]
}

function installBridge(paths: string[]): { emit: () => void; dispose: () => void } {
  const listeners = new Set<() => void>()
  const queue = [...paths]
  ;(globalThis as { dshDesktop?: unknown }).dshDesktop = {
    openFiles: {
      take: async () => queue.splice(0, queue.length),
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
  }
  return {
    emit: () => { for (const listener of [...listeners]) listener() },
    dispose: () => { listeners.clear() },
  }
}

function mount(): { ctx: Context; facade: Facade; notified: ReturnType<typeof vi.fn> } {
  const ctx = new Context()
  const notify = vi.fn()
  ctx.provide('contextMenus', { notify } as never)
  ctx.provide('locale', {
    register: () => () => {},
    bind: () => (key: string, vars?: Record<string, unknown>) => {
      if (key === 'openFiles.unsupported') {
        const extension = typeof vars?.extension === 'string' ? vars.extension : ''
        return `暂不支持用 AWBotDSH 打开 ${extension}`
      }
      return key
    },
    subscribe: () => () => {},
    getLocale: () => ({ active: 'zh' }),
  } as never)
  apply(ctx)
  return { ctx, facade: ctx.get('openWithAwbotdsh') as Facade, notified: notify }
}

afterEach(() => {
  delete (globalThis as { dshDesktop?: unknown }).dshDesktop
  vi.useRealTimers()
})

describe('extensionOfPath and dispatchPaths', () => {
  it('reads the extension of Windows and POSIX paths', () => {
    expect(extensionOfPath('C:\\docs\\报告.DOCX')).toBe('docx')
    expect(extensionOfPath('/tmp/封面.tar.gz')).toBe('gz')
    expect(extensionOfPath('/tmp/.env')).toBe('')
    expect(extensionOfPath('noext')).toBe('')
  })

  it('groups paths by the first registered handler that supports the extension', () => {
    const handlers = new Map<string, OpenWithHandler>([
      ['docs', { id: 'docs', extensions: ['docx', 'md'], handler: () => {} }],
      ['media', { id: 'media', extensions: ['psd', 'glb'], handler: () => {} }],
    ])
    const { tasks, unhandled } = dispatchPaths(handlers, ['a.docx', 'b.psd', 'c.exe', 'd.md'])
    expect(tasks.map(task => [task.handler.id, task.paths])).toEqual([
      ['docs', ['a.docx', 'd.md']],
      ['media', ['b.psd']],
    ])
    expect(unhandled).toEqual(['c.exe'])
  })
})

describe('apply', () => {
  it('holds startup paths until a handler registers, then routes them', async () => {
    installBridge(['C:\\docs\\a.docx'])
    const { facade, notified } = mount()
    await new Promise(resolve => setTimeout(resolve, 0))
    const received: string[][] = []
    facade.register({ id: 'docs', extensions: ['.docx'], handler: (paths) => { received.push([...paths]) } })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(received).toEqual([['C:\\docs\\a.docx']])
    expect(notified).not.toHaveBeenCalled()
  })

  it('notifies for unhandled extensions after the waiting window', async () => {
    vi.useFakeTimers()
    const bridge = installBridge(['C:\\x.exe'])
    const { notified } = mount()
    await vi.advanceTimersByTimeAsync(0)
    expect(notified).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(UNHANDLED_NOTICE_DELAY_MS)
    expect(notified).toHaveBeenCalledWith('暂不支持用 AWBotDSH 打开 .exe', false)
    bridge.dispose()
  })

  it('routes later signals and reports handler failures through the same notice channel', async () => {
    const bridge = installBridge([])
    const { facade, notified } = mount()
    const received: string[][] = []
    facade.register({ id: 'docs', extensions: ['md', 'docx'], handler: (paths) => { received.push([...paths]) } })
    facade.register({ id: 'broken', extensions: ['pdf'], handler: async () => { throw new Error('导入失败') } })
    bridge.emit()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(received).toEqual([])
    await facade.openPaths(['C:\\docs\\a.md', 'C:\\docs\\b.pdf'])
    expect(received).toEqual([['C:\\docs\\a.md']])
    expect(notified).toHaveBeenCalledWith('导入失败', false)
    await facade.openPaths(['C:\\docs\\c.exe'])
    expect(notified).toHaveBeenCalledWith('暂不支持用 AWBotDSH 打开 .exe', false)
    bridge.dispose()
  })

  it('rejects duplicate handler ids', () => {
    const { facade } = mount()
    facade.register({ id: 'docs', extensions: ['md'], handler: () => {} })
    expect(() => facade.register({ id: 'docs', extensions: ['md'], handler: () => {} })).toThrow('already registered')
  })

  it('reports the extensions of every registered handler, normalized and sorted', () => {
    const { facade } = mount()
    expect(facade.supportedExtensions()).toEqual([])
    const removeDocs = facade.register({ id: 'docs', extensions: ['.MD', 'Docx'], handler: () => {} })
    facade.register({ id: 'media', extensions: ['psd', 'md'], handler: () => {} })
    expect(facade.supportedExtensions()).toEqual(['docx', 'md', 'psd'])
    removeDocs()
    expect(facade.supportedExtensions()).toEqual(['md', 'psd'])
  })

  it('reports unhandled paths without an extension by their full path and ignores empty inputs', async () => {
    const { facade, notified } = mount()
    await facade.openPaths([])
    await facade.openPaths(['  '])
    expect(notified).not.toHaveBeenCalled()
    await facade.openPaths(['C:\\docs\\LICENSE'])
    expect(notified).toHaveBeenCalledWith('暂不支持用 AWBotDSH 打开 C:\\docs\\LICENSE', false)
  })

  it('falls back to console.warn when no context menu service exists', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const ctx = new Context()
    ctx.provide('locale', {
      register: () => () => {},
      bind: () => (key: string) => key,
      subscribe: () => () => {},
      getLocale: () => ({ active: 'zh' }),
    } as never)
    apply(ctx)
    const facade = ctx.get('openWithAwbotdsh') as Facade
    await facade.openPaths(['C:\\docs\\a.exe'])
    expect(warn).toHaveBeenCalledWith('openFiles.unsupported')
    warn.mockRestore()
  })

  it('reports a failed desktop queue read instead of crashing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    ;(globalThis as { dshDesktop?: unknown }).dshDesktop = {
      openFiles: {
        take: async () => { throw new Error('ipc failed') },
        subscribe: () => () => {},
      },
    }
    const { ctx } = mount()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(warn).toHaveBeenCalledWith('desktop open-files failed', expect.any(Error))
    warn.mockRestore()
    expect(ctx.get('openWithAwbotdsh')).toBeDefined()
  })

  it('ignores environments without a desktop bridge', () => {
    expect(desktopOpenFilesBridge()).toBeUndefined()
    const ctx = new Context()
    ctx.provide('locale', { register: () => () => {}, bind: () => (key: string) => key, subscribe: () => () => {}, getLocale: () => ({ active: 'zh' }) } as never)
    expect(() => { apply(ctx) }).not.toThrow()
    expect(ctx.get('openWithAwbotdsh')).toBeDefined()
  })
})

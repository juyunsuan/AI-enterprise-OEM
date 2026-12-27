// @vitest-environment jsdom
/**
 * 智慧生态客户端「用 AWBotDSH 打开」接线：
 * 向基座登记支持的扩展名、在文件/图片右键菜单里贡献入口，
 * 导入成功后把 `open-imported-document` 投递给已就绪的日常工作主面板。
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@aipdd/dsh-awbotdsh-api-link/client', () => ({
  framePage: (spec: { kind: string; src: string; title: string }) => ({
    kind: spec.kind,
    title: spec.title,
    render: () => null,
  }),
}))

const { apply } = await import('../src/client/index.ts')
const { ECOSYSTEM_OPEN_EXTENSIONS } = await import('../src/client/open-local.ts')

interface MenuContribution {
  id: string
  target: string
  order: number
  resolve: (
    target: { sessionId?: string; path?: string },
    signal: AbortSignal,
  ) => Promise<readonly { id: string; label: string; run?: () => Promise<void>; failureLabel?: string }[]>
}

interface Mounted {
  ctx: Record<string, unknown>
  selectPanel: ReturnType<typeof vi.fn>
  facade: {
    register: ReturnType<typeof vi.fn>
    registered: Array<{ id: string; extensions: readonly string[]; handler: (paths: readonly string[]) => Promise<void> }>
  }
  menus: MenuContribution[]
  connectFrame: (frame: HTMLIFrameElement) => () => void
}

function mount(): Mounted {
  const registrations: Array<Record<string, unknown> & { inject?: () => { connectFrame: (frame: HTMLIFrameElement) => () => void } }> = []
  const selectPanel = vi.fn()
  const registered: Mounted['facade']['registered'] = []
  const menus: MenuContribution[] = []
  const facade = {
    register: vi.fn((input: Mounted['facade']['registered'][number]) => {
      registered.push(input)
      return () => {}
    }),
    openPaths: vi.fn(),
    supportedExtensions: vi.fn(() => [...ECOSYSTEM_OPEN_EXTENSIONS, 'psd', 'glb']),
  }
  const services: Record<string, unknown> = {
    openWithAwbotdsh: facade,
    contextMenus: {
      register: (contribution: MenuContribution) => {
        menus.push(contribution)
        return () => {}
      },
      notify: vi.fn(),
    },
    remote: {
      workspaceFiles: {
        stat: async (_sessionId: string, path: string) => ({ ok: true, value: { absolutePath: `C:\\work\\${path}` } }),
      },
    },
    documentPreviews: { register: () => () => {} },
    sidebarRightTabs: { register: () => () => {} },
    worldShell: undefined,
  }
  const ctx: Record<string, unknown> = {
    effect: (fn: () => unknown) => { fn() },
    on: () => () => {},
    get: (name: string) => services[name],
    logger: { warn: () => {} },
    layout: { selectPanel },
    inject: (names: string[], fn: (scope: unknown) => void) => {
      for (const name of names) if (services[name] === undefined) return
      fn({ get: (name: string) => services[name], effect: (callback: () => unknown) => { callback() } })
    },
    aiSurface: {
      registerPage: () => () => {},
      button: () => ({ active: () => false, enabled: true, open: () => {}, close: () => {}, t: (key: string) => key }),
      tabs: { getSnapshot: () => [], subscribe: () => () => {} },
    },
    locale: {
      register: vi.fn(),
      bind: () => (key: string) => key,
      subscribe: () => () => {},
      getLocale: () => ({ active: 'zh' }),
    },
    slots: {
      inject: (_name: string, fn: () => void) => { fn() },
      register: (spec: Record<string, unknown>) => {
        registrations.push(spec)
        return () => {}
      },
    },
  }
  apply(ctx as never)
  const mainSpec = registrations.find(item => item.name === 'main' && item.key === 'awbotdsh-intelligent-work-daily')
  if (!mainSpec?.inject) throw new Error('daily main slot inject missing')
  return { ctx, selectPanel, facade: { ...facade, registered }, menus, connectFrame: mainSpec.inject().connectFrame }
}

describe('ecosystem open with AWBotDSH client wiring', () => {
  it('registers its extensions with the shared dispatcher and contributes file/image menu items', () => {
    const mounted = mount()
    expect(mounted.facade.register).toHaveBeenCalledOnce()
    expect(mounted.facade.registered[0]).toMatchObject({
      id: 'awbotdsh-intelligent-ecosystem',
      extensions: ECOSYSTEM_OPEN_EXTENSIONS,
    })
    expect(mounted.menus.map(item => item.target).sort()).toEqual(['file', 'image'])
  })

  it('imports a local file and posts open-imported-document to a ready daily main frame', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ kind: 'word', id: 5, summary: { title: '周报' } }), {
      status: 200, headers: { 'content-type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)
    const mounted = mount()
    const frame = document.createElement('iframe')
    frame.setAttribute('src', '/intelligent-work/daily')
    document.body.appendChild(frame)
    const dispose = mounted.connectFrame(frame)
    const posted: unknown[] = []
    frame.contentWindow!.postMessage = ((message: unknown) => { posted.push(message) }) as never
    // 先让日常工作主面板 ready，宿主才认为它可接收投递。
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'awbotdsh-intelligent-work:ready' },
      origin: window.location.origin,
      source: frame.contentWindow,
    }))
    const handler = mounted.facade.registered[0]?.handler
    if (handler === undefined) throw new Error('handler missing')
    await handler(['C:\\docs\\周报.md'])
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(mounted.selectPanel).toHaveBeenCalledWith('awbotdsh-intelligent-work-daily')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(posted).toContainEqual({ type: 'awbotdsh-intelligent-work:open-imported-document', kind: 'word', id: 5 })
    dispose()
    frame.remove()
    vi.unstubAllGlobals()
  })

  it('hides the menu item for unsupported file types and shows it for supported ones', async () => {
    const mounted = mount()
    const fileMenu = mounted.menus.find(item => item.target === 'file')
    const imageMenu = mounted.menus.find(item => item.target === 'image')
    if (fileMenu === undefined || imageMenu === undefined) throw new Error('menus missing')
    const signal = new AbortController().signal
    expect(await fileMenu.resolve({ sessionId: 's1', path: 'report.docx' }, signal)).toHaveLength(1)
    expect(await fileMenu.resolve({ sessionId: 's1', path: 'archive.exe' }, signal)).toEqual([])
    expect(await imageMenu.resolve({ sessionId: 's1', path: 'cover.psd' }, signal)).toHaveLength(1)
    expect(await imageMenu.resolve({ path: 'cover.psd' }, signal)).toEqual([])
  })
})

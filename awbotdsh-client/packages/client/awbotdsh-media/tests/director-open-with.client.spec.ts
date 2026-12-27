// @vitest-environment jsdom
/**
 * 「用 AWBotDSH 打开」3D 模型：DirectorDesk 收到 initialFiles 时自动打开（或新建）3D 场景并导入模型，
 * 导入后通知调用方清空。
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DirectorDesk } from '../src/client/director/DirectorDesk.tsx'
import { emptyStageDocument } from '../src/stage/domain/normalize.ts'
import type { ProjectId } from '../src/contract/ids.ts'
import type { StageDocument } from '../src/contract/stage.ts'

// jsdom 没有 WebGL：用空壳替换 three 的 WebGLRenderer。
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>()
  class FakeWebGLRenderer {
    readonly domElement: HTMLCanvasElement
    constructor() {
      this.domElement = document.createElement('canvas')
    }
    setPixelRatio(): void {}
    setSize(): void {}
    setClearColor(): void {}
    render(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer }
})

const STAGE: StageDocument = emptyStageDocument('project-1' as ProjectId, 'stage-1', '2026-01-01T00:00:00.000Z')

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function installFetch(): Array<{ url: string; method: string }> {
  const calls: Array<{ url: string; method: string }> = []
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    calls.push({ url: input, method: init?.method ?? 'GET' })
    if (input === '/api/drama/state') return jsonResponse({ settings: {}, projects: [] })
    if (input === '/api/drama/stage-blender') return jsonResponse({ available: false })
    if (input.startsWith('/api/drama/stage-list')) {
      return jsonResponse({ stages: [{ id: 'stage-1', title: '测试导演台', updatedAt: '2026-01-01T00:00:00.000Z', shotCount: 1 }], broken: [] })
    }
    if (input.startsWith('/api/drama/stage?')) return jsonResponse(STAGE)
    return jsonResponse({ error: `unexpected ${input}` }, 500)
  })
  return calls
}

function setupDom(): { container: HTMLElement; root: ReturnType<typeof createRoot> } {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  if (typeof URL.createObjectURL !== 'function') {
    Object.defineProperty(URL, 'createObjectURL', { value: () => 'blob:mock-model', configurable: true })
  }
  if (typeof URL.revokeObjectURL !== 'function') {
    Object.defineProperty(URL, 'revokeObjectURL', { value: () => undefined, configurable: true })
  }
  const container = document.createElement('div')
  document.body.append(container)
  return { container, root: createRoot(container) }
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}

async function waitFor(check: () => boolean): Promise<void> {
  for (let index = 0; index < 40; index += 1) {
    if (check()) return
    await flush()
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('DirectorDesk open with AWBotDSH', () => {
  it('opens the first stage and imports the supplied model file, then clears it', async () => {
    installFetch()
    const { container, root } = setupDom()
    const onLoaded = vi.fn()
    const file = new File(['glTF'], 'chair.glb', { type: 'model/gltf-binary' })
    await act(async () => {
      root.render(createElement(DirectorDesk, {
        locale: 'zh', projectId: 'project-1', onBack: () => undefined,
        initialFiles: [{ file, path: 'C:\\models\\chair.glb' }],
        onInitialFilesLoaded: onLoaded,
      }))
    })
    await waitFor(() => container.textContent?.includes('chair') ?? false)
    expect(container.textContent).toContain('chair')
    expect(onLoaded).toHaveBeenCalledOnce()
  })

  it('creates a stage when the project has none', async () => {
    const calls: Array<{ url: string; method: string }> = []
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      calls.push({ url: input, method: init?.method ?? 'GET' })
      if (input === '/api/drama/state') return jsonResponse({ settings: {}, projects: [] })
      if (input === '/api/drama/stage-blender') return jsonResponse({ available: false })
      if (input.startsWith('/api/drama/stage-list')) return jsonResponse({ stages: [], broken: [] })
      if (input === '/api/drama/stage-create') {
        const document = { ...STAGE, id: 'stage-created', title: '未命名 3D' }
        return jsonResponse({ stage: document })
      }
      return jsonResponse({ error: `unexpected ${input}` }, 500)
    })
    const { container, root } = setupDom()
    const onLoaded = vi.fn()
    const file = new File(['glTF'], 'vase.glb', { type: 'model/gltf-binary' })
    await act(async () => {
      root.render(createElement(DirectorDesk, {
        locale: 'zh', projectId: 'project-1', onBack: () => undefined,
        initialFiles: [{ file, path: 'C:\\models\\vase.glb' }],
        onInitialFilesLoaded: onLoaded,
      }))
    })
    await waitFor(() => container.textContent?.includes('vase') ?? false)
    expect(container.textContent).toContain('vase')
    expect(calls.some(call => call.url === '/api/drama/stage-create' && call.method === 'POST')).toBe(true)
    expect(onLoaded).toHaveBeenCalledOnce()
  })
})

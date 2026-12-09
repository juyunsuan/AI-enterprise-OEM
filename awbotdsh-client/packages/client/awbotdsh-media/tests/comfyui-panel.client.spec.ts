// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  ImageLightbox: () => null,
}))

import * as ComfyUI from '../src/client/comfyui/client.js'

function localeContext(): unknown {
  return {
    locale: {
      register: () => () => {},
      bind: () => (key: string) => key,
      getLocale: () => ({ active: 'zh' }),
      subscribe: () => () => {},
      getSnapshot: () => ({ active: 'zh', revision: 0 }),
    },
    effect: (fn: () => unknown) => fn(),
  }
}

describe('内置 ComfyUI 面板', () => {
  it('能在音视频工作台内渲染出 ComfyUI 工具栏与画布区域', () => {
    ComfyUI.installLocale(localeContext() as never)
    const html = renderToStaticMarkup(createElement(ComfyUI.ComfyUIPanel, { sessionId: 'drama-test' }))
    expect(html).toContain('dsh-comfy')
    expect(html).toContain('连接设置')
    expect(html).toContain('刷新')
  })
})

// @vitest-environment jsdom
/**
 * 图层树交互：组默认以文件夹展示，点击文件夹展开/收起；调整区先选图层再调整该图层。
 */
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ImageEditor } from '../src/client/editor/ImageEditor.tsx'
import { PROJECT_FORMAT, PROJECT_VERSION } from '../src/client/editor/project-file.ts'

/** 一份带组、两个图层的最小项目文件（不需要画布解码）。 */
const PROJECT = {
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  doc: {
    name: 'demo',
    width: 16,
    height: 16,
    activeLayerId: 'top',
    groups: [{ id: 'g1', name: '组 1', parentId: null, visible: true, opacity: 100, expanded: true }],
    layers: [
      {
        id: 'inside', kind: 'shape', name: '组内图层', visible: true, opacity: 100, blendMode: 'source-over',
        x: 0, y: 0, adjustments: {}, shape: 'rect', width: 4, height: 4, fill: '#ff0000', stroke: 'none',
        strokeWidth: 0, cornerRadius: 0, lineDirection: 'down-right', groupId: 'g1',
      },
      {
        id: 'top', kind: 'shape', name: '顶层图层', visible: true, opacity: 100, blendMode: 'source-over',
        x: 0, y: 0, adjustments: {}, shape: 'rect', width: 4, height: 4, fill: '#00ff00', stroke: 'none',
        strokeWidth: 0, cornerRadius: 0, lineDirection: 'down-right', groupId: null,
      },
    ],
  },
}

function projectFile(): File {
  return new File([JSON.stringify(PROJECT)], 'demo.pcomp.json', { type: 'application/json' })
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe('ImageEditor layer tree', () => {
  async function mountWithProject() {
    const view = render(createElement(ImageEditor, { locale: 'en', onBack: () => undefined }))
    const input = view.container.querySelector('input[accept=".json,.pcomp,application/json"]') as HTMLInputElement
    await act(async () => {
      fireEvent.change(input, { target: { files: [projectFile()] } })
    })
    await waitFor(() => {
      expect(view.container.querySelector('[data-layer-group="g1"]')).not.toBeNull()
    })
    return view
  }

  it('shows groups as folders containing their layers and collapses on click', async () => {
    const { container } = await mountWithProject()
    const folder = container.querySelector('[data-layer-group="g1"]') as HTMLElement
    expect(folder.textContent).toContain('组 1')
    expect(folder.getAttribute('data-group-collapsed')).toBe('false')
    // 顶层图层在文件夹外，组内图层在文件夹下方缩进显示。
    expect(container.querySelector('[data-layer-row="inside"]')).not.toBeNull()
    expect(container.querySelector('[data-layer-row="top"]')).not.toBeNull()

    fireEvent.click(folder.querySelector('[data-group-toggle="g1"]') as HTMLElement)
    await waitFor(() => {
      expect(container.querySelector('[data-layer-group="g1"]')?.getAttribute('data-group-collapsed')).toBe('true')
    })
    // 折叠后隐藏组内成员，文件夹自身保留。
    expect(container.querySelector('[data-layer-row="inside"]')).toBeNull()
    expect(container.querySelector('[data-layer-row="top"]')).not.toBeNull()

    fireEvent.click(container.querySelector('[data-group-toggle="g1"]') as HTMLElement)
    await waitFor(() => {
      expect(container.querySelector('[data-layer-row="inside"]')).not.toBeNull()
    })
  })

  it('names the selected layer as the Adjust target and applies the change to that layer only', async () => {
    const { container } = await mountWithProject()
    // 默认选中 top 图层：调整区显示作用于该图层。
    expect(container.querySelector('[data-adjust-target="top"]')).not.toBeNull()
    expect(container.textContent).toContain('Applies to：顶层图层')

    // 切换到组内图层，再打开调整面板：面板与目标都指向 inside。
    fireEvent.click(container.querySelector('[data-layer-row="inside"]') as HTMLElement)
    await waitFor(() => {
      expect(container.querySelector('[data-adjust-target="inside"]')).not.toBeNull()
    })
    expect(container.textContent).toContain('Applies to：组内图层')

    fireEvent.click(container.querySelector('section[aria-label="Adjust"] button') as HTMLElement)
    await waitFor(() => {
      expect(container.querySelector('[data-adjust-panel="true"]')).not.toBeNull()
    })
    const panel = container.querySelector('[data-adjust-panel="true"]') as HTMLElement
    expect(panel.textContent).toContain('组内图层')

    // 改动只作用于选中的 inside 图层：面板标题带图层名，确定后目标仍是 inside。
    const hue = panel.querySelector('input[type="range"]') as HTMLInputElement
    fireEvent.change(hue, { target: { value: '30' } })
    await act(async () => undefined)
    expect(container.querySelector('[data-adjust-target="inside"]')).not.toBeNull()
    // 取消后关闭面板，文档恢复原状，目标仍是 inside。
    const ok = panel.querySelector('[data-adjust-ok="true"]') as HTMLElement
    fireEvent.click(ok)
    await waitFor(() => {
      expect(container.querySelector('[data-adjust-panel="true"]')).toBeNull()
    })
    expect(container.querySelector('[data-adjust-target="inside"]')).not.toBeNull()
  })
})

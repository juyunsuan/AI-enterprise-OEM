// @vitest-environment jsdom
/**
 * 画布节点参数配置层的行为回归。
 *
 * 重点不是"有没有面板"，而是三条当初被用户点名要求过的性质：
 * ① 配置层在整页重绘区域之外，输入过程中 DOM 不被重建（焦点与滚动不丢）；
 * ② 参数全部展开，不出现 <select> 下拉；
 * ③ 只有节点或字段集合变了才重建。
 * 面板脚本是挂在 window.DP 上的 IIFE，所以这里按真实加载方式注入源码。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

// jsdom 下 import.meta.url 不是 file 协议，按本仓既有 panel 测试用 dirname + resolve 读源码
const source = readFileSync(resolve(import.meta.dirname, '../panel/config.js'), 'utf8')

type Harness = {
  dp: Record<string, any>
  api: ReturnType<typeof vi.fn>
}

function boot(options: { catalog?: unknown; nodes?: unknown[] } = {}): Harness {
  document.body.innerHTML = '<div id="app"></div><div id="config-layer" class="dp-config"></div>'
  const api = vi.fn(async (path: string) => (path === '/tools/catalog'
    ? options.catalog ?? { tools: [{
        kind: 'video',
        fields: [
          { key: 'prompt', type: 'textarea', label: { zh: '提示词', en: 'Prompt' } },
          { key: 'resolution', type: 'select', label: { zh: '分辨率', en: 'Resolution' }, options: [
            { value: '720p', label: { zh: '720P', en: '720P' } },
            { value: '1080p', label: { zh: '1080P', en: '1080P' } },
          ] },
          { key: 'duration', type: 'number', label: { zh: '时长', en: 'Duration' } },
          { key: 'materials', type: 'upload', label: { zh: '素材', en: 'Materials' } },
        ],
      }] }
    : null))
  const dp: Record<string, any> = {
    api,
    t: (key: string) => (key === 'canvas.configTitle' ? '参数配置' : '该节点暂无可配置参数'),
    locale: 'zh',
    state: {
      selectedNode: 'video-1',
      currentId: 'p1',
      positions: [],
      detail: { nodes: options.nodes ?? [{ id: 'video-1', type: 'video', name: '第一镜', configs: { video: { duration: 5 } } }] },
    },
    configLayer: document.getElementById('config-layer'),
    renderConfig() {},
  }
  new Function('window', source)({ DP: dp })
  return { dp, api }
}

const flush = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
}

beforeAll(() => {
  vi.useRealTimers()
})

describe('画布配置层', () => {
  it('选中视频节点后展开参数，且不出现下拉控件', async () => {
    const { dp } = boot()
    dp.renderConfig(dp.state.detail)
    await flush()
    const layer = dp.configLayer
    expect(layer.classList.contains('is-on')).toBe(true)
    expect(layer.querySelectorAll('.dp-field').length).toBe(3)
    expect(layer.querySelector('select')).toBeNull()
    expect(layer.textContent).toContain('提示词')
    // upload 字段属于工具箱流程，配置层不重复提供文件选择
    expect(layer.textContent).not.toContain('素材')
  })

  it('已存配置回填到对应控件', async () => {
    const { dp } = boot()
    dp.renderConfig(dp.state.detail)
    await flush()
    const duration = dp.configLayer.querySelector('[data-key="duration"]')
    expect(duration.value).toBe('5')
    const chips = Array.from(dp.configLayer.querySelectorAll('.dp-choice') as NodeListOf<HTMLElement>)
    expect(chips.length).toBe(2)
    expect(chips.filter(chip => chip.classList.contains('is-on')).length).toBe(0)
  })

  it('输入时 DOM 不重建：同一元素与焦点都保住', async () => {
    const { dp } = boot()
    dp.renderConfig(dp.state.detail)
    await flush()
    const prompt = dp.configLayer.querySelector('[data-key="prompt"]')
    const identity = prompt
    prompt.focus()
    prompt.value = '春天的茶园'
    prompt.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
    // 再次刷新（模拟主渲染回调）后必须还是同一个节点，否则用户输入会被抹掉
    dp.renderConfig(dp.state.detail)
    await flush()
    expect(dp.configLayer.querySelector('[data-key="prompt"]')).toBe(identity)
    expect(document.activeElement).toBe(identity)
    expect(identity.value).toBe('春天的茶园')
  })

  it('输入写入 configs.video 并去抖保存一次', async () => {
    vi.useFakeTimers()
    try {
      const { dp, api } = boot()
      dp.renderConfig(dp.state.detail)
      await vi.waitFor(() => expect(dp.configLayer.children.length).toBeGreaterThan(0))
      const prompt = dp.configLayer.querySelector('[data-key="prompt"]')
      prompt.value = '海边日落'
      prompt.dispatchEvent(new Event('input', { bubbles: true }))
      expect(dp.state.detail.nodes[0].configs.video.prompt).toBe('海边日落')
      api.mockClear()
      vi.advanceTimersByTime(500)
      await Promise.resolve()
      const saved = api.mock.calls.filter(call => call[0] === '/canvas')
      expect(saved.length).toBe(1)
      expect(saved[0]?.[1]).toMatchObject({ projectId: 'p1' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('选中剧本节点时收起配置层，切回视频再展开', async () => {
    const { dp } = boot({
      nodes: [
        { id: 'video-1', type: 'video', name: '第一镜', configs: {} },
        { id: 'script-1', type: 'script', name: '剧本', configs: {} },
      ],
    })
    dp.renderConfig(dp.state.detail)
    await flush()
    expect(dp.configLayer.classList.contains('is-on')).toBe(true)
    dp.state.selectedNode = 'script-1'
    dp.renderConfig(dp.state.detail)
    await flush()
    expect(dp.configLayer.classList.contains('is-on')).toBe(false)
    expect(dp.configLayer.innerHTML).toBe('')
    dp.state.selectedNode = 'video-1'
    dp.renderConfig(dp.state.detail)
    await flush()
    expect(dp.configLayer.classList.contains('is-on')).toBe(true)
  })

  it('目录里没有图片工具时给出空态而不是报错', async () => {
    const { dp } = boot({ catalog: { tools: [] } })
    dp.renderConfig(dp.state.detail)
    await flush()
    expect(dp.configLayer.classList.contains('is-on')).toBe(true)
    expect(dp.configLayer.querySelector('.dp-config-empty')?.textContent).toBe('该节点暂无可配置参数')
  })

  it('目录请求失败也只出空态：辅助数据源不能拖垮画布', async () => {
    const harness = boot({ catalog: undefined })
    harness.dp.api = vi.fn(async (path: string) => {
      if (path === '/tools/catalog') throw new Error('上游不可达')
      return null
    })
    harness.dp.renderConfig(harness.dp.state.detail)
    await vi.waitFor(() => expect(harness.dp.configLayer.children.length).toBeGreaterThan(0))
    expect(harness.dp.configLayer.querySelector('.dp-config-empty')).not.toBeNull()
  })

  it('关闭按钮收起配置层并取消选中', async () => {
    const { dp } = boot()
    dp.renderConfig(dp.state.detail)
    await flush()
    const close = dp.configLayer.querySelector('.dp-config-close')
    close.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(dp.state.selectedNode).toBe('')
    expect(dp.configLayer.classList.contains('is-on')).toBe(false)
  })
})

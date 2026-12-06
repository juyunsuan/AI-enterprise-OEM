// @vitest-environment jsdom
/**
 * 画布节点参数配置层的行为回归。
 *
 * 重点不是"有没有面板"，而是四条被用户点名或实际踩过的性质：
 * ① 配置层在整页重绘区域之外，输入过程中 DOM 不重建（焦点与滚动不丢）；
 * ② 参数全部展开，不出现 <select> 下拉；
 * ③ 只有节点或字段集合变了才重建；
 * ④ 改动真的落盘到 /configs（canvas.json 只存坐标，写那里等于没存）。
 *
 * 字段表内置在面板里，与 mediaParamsOf 的白名单一一对应；
 * 面板脚本是挂在 window.DP 上的 IIFE，所以按真实加载方式注入源码。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

// jsdom 下 import.meta.url 不是 file 协议，按本仓既有 panel 测试用 dirname + resolve 读源码
const source = readFileSync(resolve(import.meta.dirname, '../panel/config.js'), 'utf8')

const COPY: Record<string, string> = {
  'canvas.configTitle': '参数配置',
  'canvas.fieldPrompt': '提示词',
  'canvas.fieldPromptHint': '画面描述，留空则沿用剧本与场景设定',
  'canvas.fieldRatio': '画面比例',
  'canvas.fieldSize': '尺寸',
  'canvas.fieldSizeHint': '宽 x 高，例如 1024x1024',
  'canvas.fieldResolution': '分辨率',
  'canvas.fieldDuration': '时长（秒）',
}

type Harness = { dp: Record<string, any>; api: ReturnType<typeof vi.fn> }

function boot(options: { configs?: Record<string, unknown> } = {}): Harness {
  document.body.innerHTML = '<div id="app"></div><div id="config-layer" class="dp-config"></div>'
  const api = vi.fn(async (path: string) => (path === '/configs'
    ? { ok: true }
    : { projectId: 'p1', configs: options.configs ?? {} }))
  const dp: Record<string, any> = {
    api,
    t: (key: string) => COPY[key] ?? key,
    locale: 'zh',
    NODE_DEFS: [
      { id: 'script', titleKey: 'node.script' },
      { id: 'image', titleKey: 'node.image' },
      { id: 'video', titleKey: 'node.video' },
    ],
    state: {
      selectedNode: 'video',
      currentId: 'p1',
      positions: {},
      configs: options.configs ?? {},
      detail: null,
    },
    configLayer: document.getElementById('config-layer'),
    renderConfig() {},
  }
  new Function('window', source)({ DP: dp })
  return { dp, api }
}

const chipsOf = (layer: HTMLElement, key: string): HTMLElement[] =>
  Array.from(layer.querySelectorAll(`.dp-choice[data-key="${key}"]`))

describe('画布配置层', () => {
  it('选中视频节点后展开全部参数，且不出现下拉控件', () => {
    const { dp } = boot()
    dp.renderConfig()
    const layer = dp.configLayer
    expect(layer.classList.contains('is-on')).toBe(true)
    expect(layer.querySelectorAll('.dp-field').length).toBe(4)
    expect(layer.querySelector('select')).toBeNull()
    const text = layer.textContent
    expect(text).toContain('提示词')
    expect(text).toContain('分辨率')
    expect(text).toContain('画面比例')
    expect(text).toContain('时长（秒）')
    expect(chipsOf(layer, 'resolution').map(chip => chip.dataset.value)).toEqual(['720p', '1080p'])
    expect(chipsOf(layer, 'ratio').map(chip => chip.dataset.value)).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4'])
  })

  it('已存配置回填到对应控件', () => {
    const { dp } = boot({ configs: { video: { video: { durationSec: 5, resolution: '1080p' } } } })
    dp.renderConfig()
    expect((dp.configLayer.querySelector('[data-key="durationSec"]') as HTMLInputElement).value).toBe('5')
    const on = chipsOf(dp.configLayer, 'resolution').filter(chip => chip.classList.contains('is-on'))
    expect(on.map(chip => chip.dataset.value)).toEqual(['1080p'])
  })

  it('输入时 DOM 不重建：同一元素与焦点都保住', () => {
    const { dp } = boot()
    dp.renderConfig()
    const prompt = dp.configLayer.querySelector('[data-key="prompt"]') as HTMLTextAreaElement
    prompt.focus()
    prompt.value = '春天的茶园'
    prompt.dispatchEvent(new Event('input', { bubbles: true }))
    dp.renderConfig()
    expect(dp.configLayer.querySelector('[data-key="prompt"]')).toBe(prompt)
    expect(document.activeElement).toBe(prompt)
    expect(prompt.value).toBe('春天的茶园')
  })

  it('改动写入 configs 并去抖保存到 /configs，而不是只存坐标', async () => {
    vi.useFakeTimers()
    try {
      const { dp, api } = boot()
      dp.renderConfig()
      const prompt = dp.configLayer.querySelector('[data-key="prompt"]') as HTMLTextAreaElement
      prompt.value = '海边日落'
      prompt.dispatchEvent(new Event('input', { bubbles: true }))
      expect(dp.state.configs.video.video.prompt).toBe('海边日落')
      api.mockClear()
      vi.advanceTimersByTime(500)
      await Promise.resolve()
      const saved = api.mock.calls.filter(call => call[0] === '/configs')
      expect(saved.length).toBe(1)
      expect(saved[0]?.[1]).toMatchObject({
        projectId: 'p1',
        configs: { video: { video: { prompt: '海边日落' } } },
      })
      // 坐标接口不该被配置写入顺带触发
      expect(api.mock.calls.filter(call => call[0] === '/canvas').length).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('选项点击写回对应键并互斥高亮', () => {
    const { dp } = boot()
    dp.renderConfig()
    const [, high] = chipsOf(dp.configLayer, 'resolution')
    high!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(dp.state.configs.video.video.resolution).toBe('1080p')
    expect(high!.classList.contains('is-on')).toBe(true)
    expect(chipsOf(dp.configLayer, 'resolution')[0]!.classList.contains('is-on')).toBe(false)
  })

  it('剧本节点不出配置层；图片节点出提示词、比例与尺寸', () => {
    const { dp } = boot()
    dp.renderConfig()
    expect(dp.configLayer.classList.contains('is-on')).toBe(true)
    dp.state.selectedNode = 'script'
    dp.renderConfig()
    expect(dp.configLayer.classList.contains('is-on')).toBe(false)
    expect(dp.configLayer.innerHTML).toBe('')
    dp.state.selectedNode = 'image'
    dp.renderConfig()
    expect(dp.configLayer.classList.contains('is-on')).toBe(true)
    const keys = Array.from(dp.configLayer.querySelectorAll('.dp-field-input')).map(node => (node as HTMLElement).dataset.key)
    expect(keys).toEqual(['prompt', 'size'])
    expect(chipsOf(dp.configLayer, 'ratio').length).toBe(5)
    expect(dp.configLayer.querySelector('[data-key="size"]')?.getAttribute('placeholder')).toBe('宽 x 高，例如 1024x1024')
  })

  it('字段表内置：渲染不请求工具箱目录', () => {
    const { dp, api } = boot()
    dp.renderConfig()
    expect(api).not.toHaveBeenCalled()
  })

  it('关闭按钮收起配置层并取消选中', () => {
    const { dp } = boot()
    dp.renderConfig()
    const close = dp.configLayer.querySelector('.dp-config-close') as HTMLElement
    close.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(dp.state.selectedNode).toBe('')
    expect(dp.configLayer.classList.contains('is-on')).toBe(false)
  })
})
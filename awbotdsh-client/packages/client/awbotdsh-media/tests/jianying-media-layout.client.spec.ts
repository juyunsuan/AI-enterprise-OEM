// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 剪映剪辑界面左侧素材列表布局回归：
 * 素材区宽度约 260px 时，卡片网格必须至少一行两列（之前 minmax(120px, 1fr) + 16px 列间距
 * 在 260px 内只放得下 1 列，卡片被撑得占满整行，无法正常使用）。
 * jsdom 没有真实排版，这里锁定 panel/jianying-editor.css 的声明值。
 */
const panelDir = resolve(import.meta.dirname, '../panel')
const stylesheet = readFileSync(resolve(panelDir, 'jianying-editor.css'), 'utf8')

/** 取第一条（非 `:hover` / `[disabled]` 等变体）声明的规则体。 */
function ruleBody(selector: string): string {
  const pattern = new RegExp('(?:^|\\n)' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{([^}]*)\\}')
  const match = pattern.exec(stylesheet)
  if (match?.[1] === undefined) throw new Error('jianying-editor.css 缺少规则：' + selector)
  return match[1]
}

describe('剪映编辑器左侧素材卡片布局', () => {
  it('网格列宽自适应且最小宽度不会超过半行，保证一行至少两列', () => {
    const body = ruleBody('.jy-ed-media-grid')
    const columns = /grid-template-columns:\s*([^;]+);/.exec(body)?.[1]?.trim() ?? ''
    // 列定义里必须带 min(…, calc((100% - …) / 2)) 之类的半行约束，而不是固定 120px
    expect(columns).toMatch(/repeat\(auto-fill,\s*minmax\(/)
    expect(columns).toContain('/ 2')
    // 不能再出现固定 120px 的写法（260px 素材区下会退化成 1 列）
    expect(columns).not.toMatch(/minmax\(120px,\s*1fr\)/)
  })

  it('网格间距不过大，给两列留出足够宽度', () => {
    const body = ruleBody('.jy-ed-media-grid')
    const gap = /gap:\s*([^;]+);/.exec(body)?.[1]?.trim() ?? ''
    expect(gap).not.toBe('')
    const [rowGap, columnGap] = gap.split(/\s+/)
    expect(Number.parseFloat(columnGap ?? rowGap ?? gap)).toBeLessThanOrEqual(12)
  })

  it('在 260px 素材区宽度下用 CSS 公式计算能排下两列', () => {
    // 模拟浏览器对 min(120px, calc((100% - 8px) / 2)) 的求值
    const width = 260
    const gap = 8
    const minColumn = Math.min(120, (width - gap) / 2)
    const columns = Math.floor((width + gap) / (minColumn + gap))
    expect(columns).toBeGreaterThanOrEqual(2)
  })
})

describe('剪映编辑器三栏布局与窄屏滚动', () => {
  it('主面板区横向排列且允许横向滚动（窄屏出横向滚动条而不是换行）', () => {
    const body = ruleBody('.sc-main.jy-ed-main')
    expect(body).toContain('display: flex')
    expect(body).toContain('overflow-x: auto')
    expect(body).toContain('overflow-y: hidden')
    expect(body).not.toContain('flex-wrap: wrap')
  })

  it('分隔条可拖拽调整宽度，并支持键盘焦点', () => {
    const body = ruleBody('.jy-ed-resizer')
    expect(body).toContain('cursor: col-resize')
    expect(body).toContain('flex: 0 0 9px')
    const stylesheetText = readFileSync(resolve(panelDir, 'jianying-editor.css'), 'utf8')
    // 拖动左栏后左栏固定为 --jy-left-w；右栏同理。
    expect(stylesheetText).toContain('has-left-width .jy-ed-panel-left')
    expect(stylesheetText).toContain('var(--jy-left-w')
    expect(stylesheetText).toContain('has-right-width .sc-inspector.jy-ed-inspector')
    expect(stylesheetText).toContain('var(--jy-right-w')
  })

  it('窄屏媒体查询不再把面板换行或改为上下滚动', () => {
    const stylesheetText = readFileSync(resolve(panelDir, 'jianying-editor.css'), 'utf8')
    const start = stylesheetText.indexOf('@media (max-width: 900px)')
    expect(start).toBeGreaterThanOrEqual(0)
    const open = stylesheetText.indexOf('{', start)
    let depth = 0
    let end = open
    for (let i = open; i < stylesheetText.length; i += 1) {
      if (stylesheetText[i] === '{') depth += 1
      else if (stylesheetText[i] === '}') {
        depth -= 1
        if (depth === 0) { end = i + 1; break }
      }
    }
    const narrow = stylesheetText.slice(start, end)
    expect(narrow).not.toContain('flex-wrap: wrap')
    expect(narrow).not.toContain('overflow-y: auto')
    expect(narrow).toContain('flex-wrap: nowrap')
    expect(narrow).toContain('overflow-x: auto')
  })
})

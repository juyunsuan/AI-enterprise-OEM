import { describe, expect, it } from 'vitest'
import {
  buildOralRewritePrompt,
  buildOralScriptPrompt,
  clampDuration,
  clampTitleCount,
  lintScript,
  normalizeFormula,
  parseOralScript,
} from '../src/toolbox/impl/oral-script.js'

const DELIVERY = [
  '## 内核',
  '看完这条，观众知道散养鸡蛋贵在哪。靠帮助留人。',
  '## 开头',
  '第一句候选举例（推荐）',
  '## 口播逐字稿',
  '你买鸡蛋的时候是不是也犯过难',
  '（把刚捡的蛋递到镜头前）',
  '今天让你看一眼鸡窝里到底发生了什么',
  '## 为什么这么排',
  '开头先替观众问出心里的疑问。',
  '## 标题候选',
  '散养蛋为什么贵——一句说清（推荐）',
  '## 拍之前',
  '拍一次捡蛋的全过程。',
].join('\n')

describe('oral script toolbox', () => {
  it('normalizes the duration, title count and formula', () => {
    expect(clampDuration(0)).toBe(60)
    expect(clampDuration(5)).toBe(10)
    expect(clampDuration(999)).toBe(180)
    expect(clampTitleCount(0)).toBe(3)
    expect(clampTitleCount(99)).toBe(5)
    expect(normalizeFormula('QA')).toBe('qa')
    expect(normalizeFormula('unknown')).toBe('auto')
  })

  it('builds a prompt with the six delivery sections and the word budget', () => {
    const prompt = buildOralScriptPrompt({ topic: '散养鸡蛋', duration_s: 30, title_count: 2, persona: '' })
    expect(prompt).toContain('正文 122-166 字')
    expect(prompt).toContain('## 口播逐字稿')
    expect(prompt).toContain('## 标题候选')
    expect(prompt).toContain('不许出现任何第一人称经历')
  })

  it('parses sections and strips stage directions from the spoken script', () => {
    const parsed = parseOralScript(DELIVERY)
    expect(parsed.missingSections).toEqual([])
    expect(parsed.sections['内核']).toContain('靠帮助留人')
    expect(parsed.spokenText).not.toContain('把刚捡的蛋')
    expect(parsed.spokenText).toContain('你买鸡蛋的时候')
    expect(parsed.stageNotes).toEqual(['把刚捡的蛋递到镜头前'])
    expect(parsed.titles[0]?.title).toBe('散养蛋为什么贵')
    expect(parsed.titles[0]?.recommended).toBe(true)
  })

  it('keeps the delivery usable when the script section is missing', () => {
    const parsed = parseOralScript('## 内核\n只有判断，没有稿子')
    expect(parsed.missingSections).toEqual(['口播逐字稿'])
  })

  it('blocks fake contrasts and lets clean copy pass', () => {
    const blocked = lintScript('这不是价格问题，而是信任问题。')
    expect(blocked.passed).toBe(false)
    expect(blocked.hard.some(hit => hit.rule === '不是X而是Y')).toBe(true)
    const clean = lintScript('他早上五点进鸡窝，捡完蛋直接骑车送到城里。')
    expect(clean.passed).toBe(true)
  })

  it('builds a one-round rewrite prompt with the quoted hits', () => {
    const hits = lintScript('这不是价格问题，而是信任问题。').hard
    const prompt = buildOralRewritePrompt('这不是价格问题，而是信任问题。', hits, 'ai_tell')
    expect(prompt).toContain('不是X而是Y')
    expect(prompt).toContain('只做一轮定向修改')
  })
})

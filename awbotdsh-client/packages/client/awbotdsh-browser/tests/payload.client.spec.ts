import { describe, expect, it } from 'vitest'
import { chunkMarker, composePayload, guardPayload, splitPayload, visibleTurns } from '../src/gateway/payload.ts'

describe('账本可见范围', () => {
  it('只看输入侧：assistant 不重发，工具结果要发', () => {
    expect(visibleTurns([
      { role: 'user', content: '甲' },
      { role: 'assistant', content: '站点自己的回答' },
      { role: 'tool', content: '命令输出' },
    ])).toEqual([
      { role: 'user', content: '甲' },
      { role: 'tool', content: '命令输出' },
    ])
  })

  it('纯 assistant 序列没有可发内容（网关据此拒绝空轮次）', () => {
    expect(visibleTurns([{ role: 'assistant', content: 'x' }])).toEqual([])
  })
})

describe('载荷组装', () => {
  it('单条用户输入原样发出，不加任何包装', () => {
    expect(composePayload([{ role: 'user', content: '帮我改这个函数' }])).toBe('帮我改这个函数')
  })

  it('多条输入折成一段并标出角色，工具结果用中文标头', () => {
    const text = composePayload([
      { role: 'user', content: '跑测试' },
      { role: 'tool', content: '22 passing' },
      { role: 'user', content: '按结果修一下' },
    ])
    expect(text).toContain('【user】\n跑测试')
    expect(text).toContain('【工具结果】\n22 passing')
    expect(text.split('\n\n')).toHaveLength(3)
  })

  it('空增量不产出内容', () => {
    expect(composePayload([])).toBe('')
  })
})

describe('输入上限守卫', () => {
  it('超限直接失败，绝不截断假装发全了', () => {
    const payload = 'x'.repeat(21)
    expect(() => guardPayload(payload, 20)).toThrow(/超过该站点输入上限/u)
  })

  it('上限未取证（0）时不拦截', () => {
    expect(guardPayload('x'.repeat(5000), 0)).toHaveLength(5000)
  })

  it('刚好等于上限可以发', () => {
    expect(guardPayload('x'.repeat(20), 20)).toHaveLength(20)
  })
})

describe('载荷分段', () => {
  const long = Array.from({ length: 400 }, (_u, i) => '第' + String(i) + '行：这是一段用来看断点是否落在完整行上的中文内容。').join(String.fromCharCode(10))

  it('按顺序拼回去与原文完全一致（不丢字、不改字）', () => {
    const parts = splitPayload(long, 1200)
    expect(parts.length).toBeGreaterThan(2)
    expect(parts.join('')).toBe(long)
  })

  it('每段加上分段标记后不超上限，且尽量落在行边界', () => {
    const parts = splitPayload(long, 1200)
    for (const part of parts) expect(part.length + chunkMarker(0, parts.length).length).toBeLessThanOrEqual(1200)
    expect(parts.every(part => part.endsWith(String.fromCharCode(10)) || part === parts[parts.length - 1])).toBe(true)
  })

  it('装得下就只有一段，不做多余分段', () => {
    expect(splitPayload('短句', 20000)).toEqual(['短句'])
  })

  it('上限太小到连标记都放不下时不硬切，交给上层报错', () => {
    expect(splitPayload(long, 60)).toEqual([long])
  })
})

/**
 * 装配兜底的行为：一步坏了不能拖死后面所有步——这条直接决定"聊天里没有网页模型"会不会发生。
 */
import { describe, expect, it } from 'vitest'
import { runSteps, stepSummary } from '../src/gateway/init-steps.ts'

describe('装配步骤隔离', () => {
  it('前一步抛错，后续步骤照跑', async () => {
    const seen: string[] = []
    const reports = await runSteps([
      { name: 'a', label: '第一步', run: () => { seen.push('a'); throw new Error('端口被占') } },
      { name: 'b', label: '第二步', run: () => { seen.push('b') } },
      { name: 'c', label: '第三步', run: async () => { seen.push('c') } },
    ])
    expect(seen).toEqual(['a', 'b', 'c'])
    expect(reports.map(item => item.ok)).toEqual([false, true, true])
    expect(reports[0]?.error).toBe('端口被占')
  })

  it('失败要留日志，否则运行期无从发现', async () => {
    const lines: string[] = []
    await runSteps([{ name: 'a', label: '本机 Chrome 桥', run: () => { throw new Error('没有端口') } }], message => lines.push(message))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('本机 Chrome 桥')
    expect(lines[0]).toContain('没有端口')
  })

  it('非 Error 抛出也要有可读说明', async () => {
    const reports = await runSteps([{ name: 'a', label: '内核', run: () => { throw '字符串异常' } }])
    expect(reports[0]?.error).toBe('字符串异常')
    expect(reports[0]?.ok).toBe(false)
  })
})

describe('降级摘要', () => {
  it('全好就一句话', () => {
    expect(stepSummary([
      { name: 'a', label: '配方', ok: true, error: '' },
      { name: 'b', label: '网关', ok: true, error: '' },
    ])).toBe('全部就绪')
  })

  it('降级项带上原因，面板能直接照着排查', () => {
    expect(stepSummary([
      { name: 'a', label: '配方', ok: true, error: '' },
      { name: 'b', label: '本地模型网关', ok: false, error: '连续 4 个端口都被占用' },
    ])).toBe('本地模型网关（连续 4 个端口都被占用）')
  })

  it('空清单不算就绪（避免把没装配当成装配完成）', () => {
    expect(stepSummary([])).toBe('全部就绪')
    expect(stepSummary([{ name: 'a', label: '网页模型网关', ok: false, error: '尚未注册' }])).toContain('尚未注册')
  })
})

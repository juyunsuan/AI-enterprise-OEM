import { describe, expect, it } from 'vitest'
import {
  LEDGER_MAX_AGE_MS,
  LEDGER_MAX_ENTRIES,
  commitTurn,
  contextKeyOf,
  messageKey,
  newConversationId,
  planTurn,
  type LedgerMessage,
  type LedgerState,
} from '../src/gateway/ledger.ts'

const HOUR = 3_600_000

function messages(count: number, prefix = 'm'): LedgerMessage[] {
  return Array.from({ length: count }, (_unused, index) => (
    index % 2 === 0
      ? { role: 'user', content: prefix + String(index) }
      : { role: 'assistant', content: '答' + prefix + String(index) }
  ))
}

function state(sentCount: number, updatedAt = 0, ctx = context, siteSession = 'site-1'): LedgerState {
  return {
    conversationId: newConversationId('seed'),
    contextKey: contextKeyOf(ctx),
    sentKeys: messages(sentCount).map(messageKey),
    updatedAt,
    siteSession,
  }
}

const context = { system: '你是编程助手', toolsKey: 'tools-v1' }

describe('会话账本对账', () => {
  it('首轮直接全量发送', () => {
    const plan = planTurn(undefined, messages(2), context, 0, 'c-new')
    expect(plan).toEqual({ mode: 'first', pending: messages(2), conversationId: 'c-new' })
  })

  it('历史是严格前缀时只发新增', () => {
    const plan = planTurn(state(2), messages(4), context, HOUR, 'c-new')
    expect(plan.mode).toBe('delta')
    if (plan.mode !== 'delta') return
    expect(plan.conversationId).toBe(state(2).conversationId)
    expect(plan.pending).toEqual(messages(4).slice(2))
  })

  it('同一份历史重发（纯重试）不算增量，走分叉', () => {
    expect(planTurn(state(2), messages(2), context, HOUR, 'c-new').mode).toBe('fork')
  })

  it('中途改写历史时分叉并全量重发', () => {
    const edited = [{ role: 'user', content: '改过的第一句' }, ...messages(3)]
    expect(planTurn(state(2), edited, context, HOUR, 'c-new')).toMatchObject({
      mode: 'fork', reason: 'history-diverged', pending: edited,
    })
  })

  it('system 变了分叉', () => {
    const other = { ...context, system: '换个身份' }
    expect(planTurn(state(2), messages(3), other, HOUR, 'c-new')).toMatchObject({ mode: 'fork', reason: 'context-changed' })
  })

  it('工具集变了分叉', () => {
    const other = { ...context, toolsKey: 'tools-v2' }
    expect(planTurn(state(2), messages(3), other, HOUR, 'c-new')).toMatchObject({ mode: 'fork', reason: 'context-changed' })
  })

  it('已发条目到上限分叉', () => {
    const full = state(LEDGER_MAX_ENTRIES, HOUR)
    expect(planTurn(full, messages(2, 'n'), context, HOUR * 2, 'c-new')).toMatchObject({ mode: 'fork', reason: 'entry-limit' })
  })

  it('会话超过存活时长分叉', () => {
    expect(planTurn(state(2, 0), messages(3), context, LEDGER_MAX_AGE_MS + 1, 'c-new'))
      .toMatchObject({ mode: 'fork', reason: 'age-limit' })
  })

  it('上限判定先于前缀判定：到上限的会话即使能增量也新建', () => {
    const plan = planTurn(state(LEDGER_MAX_ENTRIES, HOUR), messages(LEDGER_MAX_ENTRIES + 1, 'x'), context, HOUR * 2, 'c-new')
    expect(plan).toMatchObject({ mode: 'fork', reason: 'entry-limit' })
  })
})

describe('落账', () => {
  it('增量成功只并入新增消息', () => {
    const before = state(2)
    const plan = planTurn(before, messages(4), context, HOUR, 'c-new')
    const after = commitTurn(before, plan, messages(4), context, HOUR * 2)
    expect(after.sentKeys).toHaveLength(4)
    expect(after.conversationId).toBe(before.conversationId)
  })

  it('分叉成功重置为完整历史并换新会话 id', () => {
    const before = state(2)
    const plan = planTurn(before, messages(2), { ...context, system: '换' }, HOUR, 'c-fresh')
    const after = commitTurn(before, plan, messages(2), { ...context, system: '换' }, HOUR * 2)
    expect(after.conversationId).toBe('c-fresh')
    expect(after.sentKeys).toEqual(messages(2).map(messageKey))
    expect(after.contextKey).toBe(contextKeyOf({ ...context, system: '换' }))
  })

  it('指纹只看角色与正文：同一内容稳定，角色不同则不同', () => {
    expect(messageKey({ role: 'user', content: 'x' })).toBe(messageKey({ role: 'user', content: 'x' }))
    expect(messageKey({ role: 'user', content: 'x' })).not.toBe(messageKey({ role: 'assistant', content: 'x' }))
  })
})

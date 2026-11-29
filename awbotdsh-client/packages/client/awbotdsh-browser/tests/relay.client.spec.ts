import { describe, expect, it } from 'vitest'
import {
  RELAY_MAX_CHARS,
  RELAY_STATE_KEY,
  readRelayDrain,
  relayDrainExpression,
  relayInjectionScript,
} from '../src/gateway/relay.ts'

describe('页内中继注入脚本', () => {
  it('带上站点匹配串、去重安装与队列键', () => {
    const script = relayInjectionScript(['api/v0/chat/completion', 'aichat/api/conversation'])
    expect(script).toContain('api/v0/chat/completion')
    expect(script).toContain('aichat/api/conversation')
    expect(script).toContain(JSON.stringify(RELAY_STATE_KEY))
    expect(script).toContain('already-installed')
    expect(script).toContain('response.body.tee()')
    expect(script).toContain(String(RELAY_MAX_CHARS))
  })

  it('只旁听 POST，其它请求原样返回', () => {
    const script = relayInjectionScript(['x'])
    expect(script).toContain("method !== 'POST'")
  })

  it('排空表达式取走并清空队列', () => {
    const expression = relayDrainExpression()
    expect(expression).toContain(JSON.stringify(RELAY_STATE_KEY))
    expect(expression).toContain('state.chunks = []')
  })
})

describe('排空结果校验', () => {
  it('按顺序拼出增量正文', () => {
    expect(readRelayDrain({ chunks: ['a', 'bc'], done: false, error: '', seen: [] }))
      .toEqual({ text: 'abc', done: false, error: '', seen: [] })
  })

  it('带出被旁听到的端点清单，非字符串项丢弃', () => {
    const progress = readRelayDrain({ chunks: [], done: true, error: '', seen: ['fetch https://x/y', 7] })
    expect(progress?.seen).toEqual(['fetch https://x/y'])
  })

  it('丢掉非字符串分块而不是整体失败', () => {
    expect(readRelayDrain({ chunks: ['a', 7, null, 'b'], done: true, error: '' }))
      .toEqual({ text: 'ab', done: true, error: '', seen: [] })
  })

  it('中继缺失时给出可诊断的错误', () => {
    expect(readRelayDrain({ missing: true, chunks: [], done: false, error: '', seen: [] }))
      .toEqual({ text: '', done: false, error: 'relay-missing', seen: [] })
  })

  it.each([
    undefined,
    null,
    'text',
    7,
    {},
    { chunks: 'no', done: false, error: '' },
    { chunks: [], done: 'yes', error: '' },
    { chunks: [], done: false, error: 5 },
    { chunks: [], done: false, error: '', seen: 'nope' },
  ])('页面侧结构不合形状一律判失败：%s', (value) => {
    expect(readRelayDrain(value)).toBeNull()
  })
})

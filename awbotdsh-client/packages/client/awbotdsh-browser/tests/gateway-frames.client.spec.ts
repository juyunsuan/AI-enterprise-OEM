import { describe, expect, it } from 'vitest'
import { createSseSplitter, frameJson } from '../src/gateway/frames.ts'

describe('SSE 帧切分', () => {
  it('跨片段拼出完整帧，残段留在缓冲里', () => {
    const splitter = createSseSplitter()
    expect(splitter.push('event: ready\ndata: {"a":1}\n\nevent: mess')).toEqual([{ event: 'ready', data: '{"a":1}' }])
    expect(splitter.pendingLength).toBe('event: mess'.length)
    expect(splitter.push('age\ndata: {"b":2}\n\n')).toEqual([{ event: 'message', data: '{"b":2}' }])
    expect(splitter.flush()).toEqual([])
  })

  it('兼容 CRLF 与多个 data 行', () => {
    const splitter = createSseSplitter()
    expect(splitter.push('event:x\r\ndata:one\r\ndata:two\r\n\r\n')).toEqual([{ event: 'x', data: 'one\ntwo' }])
  })

  it('只有 data 的帧事件名为空串', () => {
    const splitter = createSseSplitter()
    expect(splitter.push('data: {"v":"字"}\n\n')).toEqual([{ event: '', data: '{"v":"字"}' }])
  })

  it('flush 吐出没有结尾空行的最后一帧', () => {
    const splitter = createSseSplitter()
    splitter.push('event: close\ndata: {}')
    expect(splitter.flush()).toEqual([{ event: 'close', data: '{}' }])
  })

  it('不成帧的超大残段直接丢弃并记为漂移，不当正文', () => {
    const splitter = createSseSplitter(10)
    expect(splitter.push('这是一段没有帧分隔符的超长文本')).toEqual([])
    expect(splitter.pendingLength).toBe(0)
  })

  it('心跳注释行不产生事件', () => {
    const splitter = createSseSplitter()
    expect(splitter.push(': keep-alive\n\n')).toEqual([])
  })
})

describe('帧内容解析', () => {
  it('JSON 帧解析出对象', () => {
    expect(frameJson({ event: '', data: '{"v":"字"}' })).toEqual({ json: { v: '字' }, raw: '{"v":"字"}' })
  })

  it('非 JSON 帧保留原文并返回 undefined', () => {
    expect(frameJson({ event: 'ping', data: 'ok' })).toEqual({ json: undefined, raw: 'ok' })
  })

  it('空 data 不尝试解析', () => {
    expect(frameJson({ event: 'close', data: '' })).toEqual({ json: undefined, raw: '' })
  })
})

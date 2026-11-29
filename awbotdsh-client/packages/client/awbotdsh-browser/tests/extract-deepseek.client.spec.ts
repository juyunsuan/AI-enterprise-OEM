import { describe, expect, it } from 'vitest'
import { createSseSplitter } from '../src/gateway/frames.ts'
import { createDeepSeekParser } from '../src/gateway/extract/deepseek.ts'
import type { SseFrame } from '../src/gateway/frames.ts'

/** 夹具形状来自 2026-11-23 取证（`forensics/deepseek-patch-*.json`），正文替换成本测试自己的字。 */
const STREAM = [
  'event: ready\ndata: {"request_message_id":1,"response_message_id":2,"model_type":"default"}\n\n',
  'event: update_session\ndata: {"updated_at":1795447534.72}\n\n',
  'data: {"v":{"response":{"message_id":2,"parent_id":1,"role":"ASSISTANT","status":"WIP"}}}\n\n',
  'data: {"p":"response/fragments/-1/content","o":"APPEND","v":"第一"}\n\n',
  'data: {"v":"段"}\n\n',
  'data: {"v":"正文"}\n\n',
  'data: {"p":"response/status","o":"REPLACE","v":"DONE"}\n\n',
  'event: close\ndata: {"click_behavior":0}\n\n',
].join('')

function feed(text: string, chunkSize = 7): { frames: SseFrame[]; rest: SseFrame[] } {
  const splitter = createSseSplitter()
  const frames: SseFrame[] = []
  for (let index = 0; index < text.length; index += chunkSize) {
    frames.push(...splitter.push(text.slice(index, index + chunkSize)))
  }
  return { frames, rest: splitter.flush() }
}

/** 单帧样本：取第一帧，取不到就抛——比把 undefined 喂进解析器更早暴露问题。 */
function onlyFrame(raw: string): SseFrame {
  const [frame] = feed(raw).frames
  if (frame === undefined) throw new Error('样本没有解析出帧：' + raw.slice(0, 40))
  return frame
}

describe('DeepSeek 流解析', () => {
  it('ready 帧给出回合锚点 id', () => {
    const parser = createDeepSeekParser()
    expect(parser.push(onlyFrame('event: ready\ndata: {"request_message_id":11,"response_message_id":22}\n\n'))).toEqual([{ kind: 'anchor', requestId: '11', responseId: '22' }])
  })

  it('补丁声明路径后，只带 v 的帧沿用同一路径续写正文', () => {
    const parser = createDeepSeekParser()
    const events = feed(STREAM).frames.flatMap(frame => parser.push(frame))
    const text = events.filter(event => event.kind === 'text')
      .map(event => event.kind === 'text' ? event.delta : '')
      .join('')
    expect(text).toBe('第一段正文')
    expect(events.some(event => event.kind === 'status' && event.status === 'WIP')).toBe(true)
    expect(events.some(event => event.kind === 'done')).toBe(true)
  })

  it('DONE 状态即结束，其后的帧不再产事件', () => {
    const parser = createDeepSeekParser()
    const frames = feed(STREAM).frames
    const before = frames.slice(0, 6)
    for (const frame of before) parser.push(frame)
    const seventh = frames[6]
    const eighth = frames[7]
    if (seventh === undefined || eighth === undefined) throw new Error('取证流不足 8 帧，样本已变')
    const done = parser.push(seventh)
    expect(done.some(event => event.kind === 'done' && event.reason === 'status')).toBe(true)
    expect(parser.push(eighth)).toEqual([])
  })

  it('close 事件独立收尾', () => {
    const parser = createDeepSeekParser()
    expect(parser.push(onlyFrame('event: close\ndata: {"click_behavior":0}\n\n'))).toEqual([{ kind: 'done', reason: 'close' }])
  })

  it('BATCH 快照不抢正文续写路径，也不把搜索片段当正文', () => {
    const stream = [
      'data: {"p":"response/fragments/-1","o":"BATCH","v":[{"p":"queries","v":[]},{"p":"results","v":[{"url":"https://example.com/a"}]}]}\n\n',
      'data: {"p":"response","o":"BATCH","v":[{"p":"fragments","v":[{"id":1,"type":"SEARCH","status":"FINISHED","content":"搜索到 11 个网页"}]}]}\n\n',
      'data: {"p":"response/fragments/-2/content","o":"APPEND","v":"钱"}\n\n',
      'data: {"v":"塘"}\n\n',
      'data: {"v":"江"}\n\n',
      'data: {"p":"response/status","o":"SET","v":"DONE"}\n\n',
    ].join('')
    const parser = createDeepSeekParser()
    const events = feed(stream).frames.flatMap(frame => parser.push(frame))
    const text = events.filter(event => event.kind === 'text').map(event => event.kind === 'text' ? event.delta : '').join('')
    expect(text).toBe('钱塘江')
    expect(text).not.toContain('搜索到')
    expect(events.some(event => event.kind === 'done')).toBe(true)
  })

  it('非正文路径的字符串补丁计入漂移，不当正文', () => {
    const parser = createDeepSeekParser()
    expect(parser.push(onlyFrame('data: {"p":"response/other","o":"REPLACE","v":"别的东西"}\n\n'))).toEqual([])
    expect(parser.stats().ignoredFrames).toBe(1)
  })

  it('心跳与不可解 data 不算漂移', () => {
    const parser = createDeepSeekParser()
    expect(parser.push(onlyFrame('data: ping\n\n'))).toEqual([])
    expect(parser.stats().ignoredFrames).toBe(0)
  })

  it('流自然结束（没等到 close）也要显式收口', () => {
    const parser = createDeepSeekParser()
    expect(parser.push(onlyFrame('data: {"p":"response/fragments/-1/content","o":"APPEND","v":"仅一段"}\n\n'))).toEqual([{ kind: 'text', delta: '仅一段' }])
    expect(parser.finish()).toEqual([{ kind: 'done', reason: 'stream-end' }])
    expect(parser.finish()).toEqual([])
  })
})

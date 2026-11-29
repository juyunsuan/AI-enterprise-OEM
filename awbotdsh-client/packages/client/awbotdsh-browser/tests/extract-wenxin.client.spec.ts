/**
 * 文心探测式解析器的行为：在**没有先验字段路径**的前提下能不能把回答收回来，
 * 并把命中的字段路径作为这一轮的真取证记录回报。
 */
import { describe, expect, it } from 'vitest'
import { createWenxinParser } from '../src/gateway/extract/wenxin.ts'

function feed(parser: ReturnType<typeof createWenxinParser>, payloads: readonly string[]): string {
  let text = ''
  const take = (events: readonly { kind: string; delta?: string }[]): void => {
    for (const event of events) if (event.kind === 'text') text += event.delta ?? ''
  }
  for (const data of payloads) take(parser.push({ event: '', data }))
  // 站点经常把整段答案塞在最后一帧（实测 20:21 那轮 2177 字一帧到齐），
  // 所以一轮的完整读法是"推完所有帧再收尾"，只看 push 会把这种回答整段漏掉。
  take(parser.finish())
  return text
}

describe('文心应答收集', () => {
  it('逐帧增长的正文被拼回完整回答', () => {
    const parser = createWenxinParser()
    const text = feed(parser, ['{"answer":"钱塘"}', '{"answer":"钱塘江"}', '{"answer":"钱塘江是浙江最大河流"}'])
    expect(text).toBe('钱塘江是浙江最大河流')
    expect(parser.stats().answerPath).toBe('answer')
  })

  it('嵌套结构里的正文字段被认出来，路径记进 stats 当取证记录', () => {
    const parser = createWenxinParser()
    expect(feed(parser, ['{"data":{"msg":{"content":"这是嵌套在第一层里的正文"}}}'])).toBe('这是嵌套在第一层里的正文')
    expect(parser.stats().answerPath).toContain('content')
  })

  it('结束标记出现即收尾，同一轮不再重复出正文', () => {
    const parser = createWenxinParser()
    const events = parser.push({ event: '', data: '{"content":"这一句已经说完了","isLast":"true"}' })
    expect(events.some(event => event.kind === 'text')).toBe(true)
    expect(events.some(event => event.kind === 'done')).toBe(true)
    expect(parser.push({ event: '', data: '{"content":"这一句已经说完了"}' })).toEqual([])
    expect(parser.finish()).toEqual([])
  })

  it('站点 toast 不当正文，真答案照样收回来', () => {
    // 实测 2026-11-24 20:07：问"1+1 等于几"却交回"感谢反馈，我将努力提供更好的回答！"
    // ——那是提交反馈的回执，挂在 showMsg 这类键上，形状完全像人话。
    const parser = createWenxinParser('用一句话回答：1+1 等于几？')
    const text = feed(parser, [
      '{"data":{"showMsg":"感谢反馈，我将努力提供更好的回答！"}}',
      '{"data":{"message":{"content":{"generator":{"text":"1"}}}}}',
      '{"data":{"message":{"content":{"generator":{"text":"1+1 等于 2。"}}}}}',
    ])
    expect(text).toBe('1+1 等于 2。')
    expect(text).not.toContain('感谢反馈')
  })

  it('只挂在 msg 键上的提示语不再当正文', () => {
    const parser = createWenxinParser()
    expect(feed(parser, ['{"msg":"已收到你的问题，正在整理"}'])).toBe('')
  })

  it('提到"加载/稍候"的真回答不会被当成回执误杀', () => {
    // 回执判定只用站点固定话术，宽词一律不收：短回答里出现"加载"也会被真问出来。
    const parser = createWenxinParser('页面加载很慢是为什么？')
    expect(feed(parser, ['{"data":{"message":{"content":{"generator":{"text":"多半是加载了大体积图片。"}}}}}'])).toBe('多半是加载了大体积图片。')
  })

  it('检索引用材料不当正文（禁令看整条路径，不只看叶子键名）', () => {
    // 实测 2026-11-24 20:21 真机：命中的是 generator.data.referenceList[21].text，
    // 叶子叫 text 完全像正文，但那是站点塞进来的搜索引用，交回去就成了"答非所问的一段材料"。
    const parser = createWenxinParser('用一句话说明钱塘江流经哪里。')
    const text = feed(parser, [
      '{"data":{"message":{"content":{"generator":{"data":{"referenceList":['
      + '{"text":"12. 阅读图文材料，完成下列要求。钱塘江主源出自安徽休宁县大尖山岭北麓的新安江，往东北流贯浙江省北部。"},'
      + '{"text":"钱塘江，道存天地之间，历代方志所载甚详，其源流变迁见于各类史料。"}]}}}}}}',
      '{"data":{"message":{"content":{"generator":{"data":{"referenceList":[{"text":"12. 阅读图文材料，完成下列要求。钱塘江主源出自安徽休宁县大尖山岭北麓的新安江，往东北流贯浙江省北部，经杭州湾入东海，河长588.73公里。"}]},"text":"钱塘江流经安徽省南部和浙江省北部，最终注入东海。"}}}}}',
    ])
    expect(text).toBe('钱塘江流经安徽省南部和浙江省北部，最终注入东海。')
    expect(parser.stats().answerPath).toBe('data.message.content.generator.text')
  })

  it('界面挂件文案不当正文，只认在变长的那一路', () => {
    // 实测 2026-11-24 20:26/20:31 真机（站点这两轮都没给回答）：解析器分别挑中
    // generator.interactiveArea.likeText 与 generator.data.actionText，交回"收到你的喜欢啦…"和"继续对话"。
    // 挂件文案既在禁令里，也从不随帧变长，两条判据都拦得住。
    const parser = createWenxinParser('用一句话回答：1+1 等于几？')
    const text = feed(parser, [
      '{"data":{"message":{"content":{"generator":{"interactiveArea":{"likeText":"收到你的喜欢啦"},"data":{"actionText":"继续对话"}}}}}}',
      '{"data":{"message":{"content":{"generator":{"text":"1+1"}}}}}',
      '{"data":{"message":{"content":{"generator":{"text":"1+1 等于 2。"}}}}}',
    ])
    expect(text).toBe('1+1 等于 2。')
    expect(parser.stats().answerPath).toBe('data.message.content.generator.text')
  })

  it('一帧到位又从不变长的短文案不收，宁缺毋滥', () => {
    // 交回一句按钮提示比报"这轮没有正文"更难发现：上层会把它当成回答记进账本。
    const parser = createWenxinParser('用一句话回答：1+1 等于几？')
    expect(feed(parser, ['{"answer":"继续","isLast":"true"}'])).toBe('')
  })

  it('正文换了字段路径时先发 reset，不把两段拼成一句', () => {
    const parser = createWenxinParser()
    // 只出现过一次的正文先攥着不交：静态文案也"只出现一次"，交早了就会把挂件当答案。
    expect(parser.push({ event: '', data: '{"answer":"这是早期的正文内容"}' }).filter(event => event.kind === 'text')).toEqual([])
    expect(parser.push({ event: '', data: '{"answer":"这是早期的正文内容，现在变长了"}' }).map(event => event.kind)).toEqual(['text'])
    const events = parser.push({ event: '', data: '{"content":"另一条路径上的正文比刚才那一段更长"}' })
    expect(events.map(event => event.kind)).toEqual(['reset', 'text'])
    expect((events[1] as { delta: string }).delta).toBe('另一条路径上的正文比刚才那一段更长')
  })

  it('整帧不是 JSON 时计为漂移，不猜内容', () => {
    const parser = createWenxinParser()
    expect(parser.push({ event: '', data: 'ping' })).toEqual([])
    expect(parser.stats().ignoredFrames).toBe(1)
  })

  it('没等到结束标记时，流自然收尾也要显式 done', () => {
    const parser = createWenxinParser()
    // 太短的一段（这里 4 字）不足以当回答，收尾只报 done，正文交给上层的报错口径。
    parser.push({ event: '', data: '{"content":"只有一段"}' })
    expect(parser.finish()).toEqual([{ kind: 'done', reason: 'stream-end' }])
  })
})

describe('回显排除', () => {
  it('响应里回显我们发的那句时，不当成回答返回', () => {
    const sent = '用一句话说钱塘江流经哪里。'
    const parser = createWenxinParser(sent)
    const events = parser.push({ event: '', data: JSON.stringify({ data: { message: { content: { generator: { text: sent } } } } }) })
    expect(events.filter(event => event.kind === 'text')).toEqual([])
  })

  it('回显与真回答同帧并存时只取回答', () => {
    const sent = '用一句话说钱塘江流经哪里。'
    const parser = createWenxinParser(sent)
    const text = feed(parser, [JSON.stringify({
      data: { message: { content: { generator: { text: sent }, answer: '钱塘江流经浙江，注入东海。' } } },
    })])
    expect(text).toBe('钱塘江流经浙江，注入东海。')
  })
})

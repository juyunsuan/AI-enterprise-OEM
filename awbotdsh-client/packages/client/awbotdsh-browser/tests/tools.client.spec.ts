import { describe, expect, it } from 'vitest'
import {
  normalizeSchema,
  parseDsmlCalls,
  parseToolOutcome,
  renderToolProtocol,
  stripMarkers,
  toDescriptors,
  validateSchema,
} from '../src/gateway/tools.ts'

const editorTool = {
  name: 'str_replace_editor',
  description: '按逐字匹配替换文件内容',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      old_str: { type: 'string' },
      new_str: { type: 'string' },
      replace_all: { type: 'boolean' },
      edits: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
      mode: { enum: ['patch', 'replace'] },
    },
    required: ['path', 'old_str', 'new_str'],
  },
}
const tools = [editorTool, {
  name: 'shell',
  description: '执行命令',
  parameters: { type: 'object', properties: { cmd: { type: 'string' }, times: { type: 'integer' } }, required: ['cmd'] },
}]

describe('工具协议渲染', () => {
  it('带工具名、模式与标记，且不带工具时返回空串', () => {
    const text = renderToolProtocol(tools)
    expect(text).toContain('str_replace_editor')
    expect(text).toContain('"required":["path","old_str","new_str"]')
    expect(text).toContain('<AWBOT_TOOL_CALL>')
    expect(text).toContain('不需要工具时，直接正常回答')
    expect(renderToolProtocol([])).toBe('')
  })
})

describe('工具调用解析', () => {
  it('标记内合法 JSON 通过校验并原样保留参数', () => {
    const outcome = parseToolOutcome('前置说明\n<AWBOT_TOOL_CALL>{"name":"shell","arguments":{"cmd":"ls"}}</AWBOT_TOOL_CALL>', tools)
    expect(outcome).toEqual({ kind: 'tool-call', name: 'shell', argumentsJson: '{"cmd":"ls"}' })
  })

  it('代码围栏与多次标记：取最后一个并剥围栏', () => {
    const text = [
      '<AWBOT_TOOL_CALL>{"name":"shell","arguments":{"cmd":"旧"}}</AWBOT_TOOL_CALL>',
      '我再改一次',
      '<AWBOT_TOOL_CALL>',
      '```json',
      '{"name":"shell","arguments":{"cmd":"新"}}',
      '```',
      '</AWBOT_TOOL_CALL>',
    ].join('\n')
    expect(parseToolOutcome(text, tools)).toEqual({ kind: 'tool-call', name: 'shell', argumentsJson: '{"cmd":"新"}' })
  })

  it('没有标记但写了裸对象也能识别', () => {
    const outcome = parseToolOutcome('好的：{"name":"shell","arguments":{"cmd":"pwd"}}', tools)
    expect(outcome).toEqual({ kind: 'tool-call', name: 'shell', argumentsJson: '{"cmd":"pwd"}' })
  })

  it('不含调用意图时按文本回答并剥掉残留标记', () => {
    expect(parseToolOutcome('这是普通回答，没有工具', tools)).toEqual({ kind: 'text', text: '这是普通回答，没有工具' })
    expect(stripMarkers('<AWBOT_TOOL_CALL>\n\n普通说明\n\n</AWBOT_TOOL_CALL>')).toBe('普通说明')
  })

  it.each([
    ['JSON 不合法', '<AWBOT_TOOL_CALL>{"name":}</AWBOT_TOOL_CALL>', /不是合法 JSON/u],
    ['数组形态', '<AWBOT_TOOL_CALL>[1,2]</AWBOT_TOOL_CALL>', /必须是对象，收到数组/u],
    ['arguments 非对象', '<AWBOT_TOOL_CALL>{"name":"shell","arguments":"ls"}</AWBOT_TOOL_CALL>', /arguments 必须是对象/u],
    ['未知工具', '<AWBOT_TOOL_CALL>{"name":"rm_rf","arguments":{}}</AWBOT_TOOL_CALL>', /不存在的工具/u],
    ['缺必填', '<AWBOT_TOOL_CALL>{"name":"shell","arguments":{}}</AWBOT_TOOL_CALL>', /缺少必填参数/u],
    ['类型不符', '<AWBOT_TOOL_CALL>{"name":"shell","arguments":{"cmd":7}}</AWBOT_TOOL_CALL>', /类型不符/u],
    ['enum 外取值', '<AWBOT_TOOL_CALL>{"name":"str_replace_editor","arguments":{"path":"a","old_str":"b","new_str":"c","mode":"wipe"}}</AWBOT_TOOL_CALL>', /不在允许列表/u],
    ['数组项内类型不符', '<AWBOT_TOOL_CALL>{"name":"str_replace_editor","arguments":{"path":"a","old_str":"b","new_str":"c","edits":[{"path":5}]}}</AWBOT_TOOL_CALL>', /edits\[0\]\.path/u],
    ['整数位给了小数', '<AWBOT_TOOL_CALL>{"name":"shell","arguments":{"cmd":"x","times":1.5}}</AWBOT_TOOL_CALL>', /期望 integer|不在工具模式/u],
  ])('%s 一律判不合规并给出原因：%s', (_name, text, pattern) => {
    const outcome = parseToolOutcome(text, tools)
    expect(outcome.kind).toBe('invalid')
    if (outcome.kind === 'invalid') expect(outcome.reason).toMatch(pattern)
  })

  it('布尔参数与可选字段合法通过', () => {
    const outcome = parseToolOutcome('<AWBOT_TOOL_CALL>{"name":"str_replace_editor","arguments":{"path":"a","old_str":"b","new_str":"c","replace_all":true}}</AWBOT_TOOL_CALL>', tools)
    expect(outcome).toEqual({ kind: 'tool-call', name: 'str_replace_editor', argumentsJson: '{"path":"a","old_str":"b","new_str":"c","replace_all":true}' })
  })

  it('工具没有参数模式时拒绝执行，不猜形状', () => {
    const outcome = parseToolOutcome('<AWBOT_TOOL_CALL>{"name":"weird","arguments":{"a":1}}</AWBOT_TOOL_CALL>', [
      { name: 'weird', description: '', parameters: undefined },
    ])
    expect(outcome.kind).toBe('invalid')
  })

  it('空输入与纯文本输入都不会被误判成工具调用', () => {
    expect(parseToolOutcome('', tools)).toEqual({ kind: 'text', text: '' })
    expect(parseToolOutcome('普通说明，含 name 字样但没有 arguments', tools)).toEqual({ kind: 'text', text: '普通说明，含 name 字样但没有 arguments' })
  })
})

describe('模式子集校验', () => {
  it('integer 与 number 区分，nullable 允许 null', () => {
    expect(validateSchema({ type: 'integer' }, 3)).toBeUndefined()
    expect(validateSchema({ type: 'integer' }, 3.5)).toMatch(/类型不符/u)
    expect(validateSchema({ type: 'string', nullable: true }, null)).toBeUndefined()
  })

  it('模式本身不可理解时拒绝执行', () => {
    expect(validateSchema(true, {})).toMatch(/没有可用的参数模式/u)
    expect(validateSchema('string', 'x')).toMatch(/没有可用的参数模式/u)
  })

  it('未实现的关键字（如 additionalProperties）不假装支持：多余字段交由 DSH 侧工具校验拦下', () => {
    expect(validateSchema({ type: 'object', additionalProperties: { type: 'string' } }, { a: 1 })).toBeUndefined()
  })

  it('错误信息带路径，便于回灌给模型改格式', () => {
    expect(validateSchema({
      type: 'object',
      properties: { nested: { type: 'object', properties: { depth: { type: 'string' } }, required: ['depth'] } },
    }, { nested: {} })).toBe('$.nested.depth 缺少必填参数')
  })
})

describe('工具描述归一', () => {
  it('同时接受 DSH 中立形态与 OpenAI function 形态', () => {
    const flat = toDescriptors([{ name: 'a', description: 'd', parameters: { type: 'object' } }])
    const wrapped = toDescriptors([{ type: 'function', function: { name: 'b', description: 'e', input_schema: { type: 'object' } } }])
    expect(flat[0]?.name).toBe('a')
    expect(wrapped[0]?.name).toBe('b')
    expect(wrapped[0]?.parameters).toEqual({ type: 'object' })
  })

  it('脏输入不炸：无名项跳过，缺模式时给空对象模式', () => {
    const items = toDescriptors([null, 'x', {}, { name: 'c' }])
    expect(items).toHaveLength(1)
    expect(items[0]).toEqual({ name: 'c', description: '', parameters: { type: 'object', properties: {} } })
  })
})

describe('harness 工具模式归一', () => {
  const dshStyle = {
    type: 'object',
    properties: {
      command: { type: 'string', required: true, enum: ['view', 'str_replace'] },
      path: { type: 'string', required: true },
      old_str: { oneOf: [{ type: 'string' }, { type: 'null' }] },
    },
  }

  it('属性内 required: true 变成顶层 required 列表', () => {
    const out = normalizeSchema(dshStyle) as { required?: string[]; properties: Record<string, unknown> }
    expect(out.required).toEqual(['command', 'path'])
    expect((out.properties.command as Record<string, unknown>).required).toBeUndefined()
    expect((out.properties.command as Record<string, unknown>).enum).toEqual(['view', 'str_replace'])
  })

  it('oneOf 类型与 null 合成 type 数组，本文件的校验器才看得懂', () => {
    const out = normalizeSchema(dshStyle) as { properties: { old_str: { type: string[] } } }
    expect(out.properties.old_str.type).toEqual(['string', 'null'])
  })

  it('归一之后缺必填参数会被拦住（不归一就放过去，工具执行才炸）', () => {
    const tools = [{ name: 'str_replace_editor', description: '', parameters: normalizeSchema(dshStyle) }]
    const bad = parseToolOutcome('<AWBOT_TOOL_CALL>{"name":"str_replace_editor","arguments":{"command":"str_replace"}}</AWBOT_TOOL_CALL>', tools)
    expect(bad.kind).toBe('invalid')
    if (bad.kind === 'invalid') expect(bad.reason).toContain('缺少必填参数')
    const good = parseToolOutcome('<AWBOT_TOOL_CALL>{"name":"str_replace_editor","arguments":{"command":"str_replace","path":"C:/tmp/a.txt","old_str":"x","new_str":"y"}}</AWBOT_TOOL_CALL>', tools)
    expect(good.kind).toBe('tool-call')
  })

  it('不修改入参，数组 items 递归归一', () => {
    const source = { type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', required: true } } } } } }
    const snapshot = JSON.stringify(source)
    const out = normalizeSchema(source) as { properties: { list: { items: { required: string[] } } } }
    expect(JSON.stringify(source)).toBe(snapshot)
    expect(out.properties.list.items.required).toEqual(['id'])
  })
})

describe('工具清单的体积控制', () => {
  const many = Array.from({ length: 40 }, (_u, index) => ({
    name: 'tool_' + String(index),
    description: '这是一个用于占位的较长工具说明，描述它做什么、什么时候用、有哪些限制，足够长以便超过清单预算。'.repeat(2),
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件绝对路径' },
        command: { type: 'string', enum: ['view', 'create', 'str_replace', 'insert'], description: '操作类型' },
        payload: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'integer' } }, description: '附加结构' },
      },
      required: ['name'],
    },
  }))

  it('清单超过预算后退化成签名，不再整段塞 schema', () => {
    const text = renderToolProtocol(many as never)
    expect(text).toContain('tool_0(path:string?, command:string?, payload:object?')
    expect(text.length).toBeLessThan(JSON.stringify(many).length)
    expect(text).not.toContain('这是一个用于占位的较长工具说明，描述它做什么、什么时候用、有哪些限制，足够长以便超过清单预算。这是一个用于占位的较长工具说明，描述它做什么、什么时候用、有哪些限制，足够长以便超过清单预算。')
  })

  it('小清单仍给完整模式，模型拿得到 enum 与类型', () => {
    const few = [{ name: 'report_word', description: '提交一个词', parameters: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] } }]
    const text = renderToolProtocol(few as never)
    expect(text).toContain('"word"')
    expect(text).toContain('report_word')
  })

  it('瘦身不影响参数校验：必填缺失仍然拦得住', () => {
    const outcome = parseToolOutcome('<AWBOT_TOOL_CALL>{"name":"tool_0","arguments":{}}</AWBOT_TOOL_CALL>', many as never)
    expect(outcome.kind).toBe('invalid')
  })
})

describe('非法 JSON 修复', () => {
  const BS = String.fromCharCode(92)

  it('Windows 路径单反斜杠被补成合法转义后能解析成调用', () => {
    const bad = '<AWBOT_TOOL_CALL>' + '{"name":"edit","arguments":{"file_path":"E:' + BS + 'wwwroot' + BS + '官网' + BS + 'index.html","old_string":"A","new_string":"B","replace_all":true}}' + '</AWBOT_TOOL_CALL>'
    const tools = [{ name: 'edit', description: '', parameters: { type: 'object', properties: { file_path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' } }, required: ['file_path'] } }]
    const outcome = parseToolOutcome(bad, tools)
    expect(outcome.kind).toBe('tool-call')
    if (outcome.kind === 'tool-call') {
      const args = JSON.parse(outcome.argumentsJson) as { file_path: string }
      expect(args.file_path.split(BS).length).toBe(4)
    }
  })

})

describe('标记残缺与截断的提取', () => {
  const tools = [{ name: 'edit', description: '', parameters: { type: 'object', properties: { file_path: { type: 'string' }, new_string: { type: 'string' } }, required: ['file_path', 'new_string'] } }]
  const shape = '{"name":"edit","arguments":{"file_path":"a.html","new_string":"AI社交"}}'

  it('只有开始标记、没有闭合时仍能取出调用', () => {
    const outcome = parseToolOutcome('<AWBOT_TOOL_CALL>' + shape, tools)
    expect(outcome.kind).toBe('tool-call')
  })

  it('候选头部残留标记前缀时先剥掉再解析', () => {
    const NL = String.fromCharCode(10)
    const outcome = parseToolOutcome('<AWBOT_TOOL_CALL>' + NL + shape + NL + '</AWBOT_TOOL_CALL>', tools)
    expect(outcome.kind).toBe('tool-call')
  })

  it('标记被写成可见文本且前面有说明文字时取最后一个对象', () => {
    const text = '我按你的要求改：' + '<AWBOT_TOOL_CALL>' + shape + '</AWBOT_TOOL_CALL>'
    const outcome = parseToolOutcome(text, tools)
    expect(outcome.kind).toBe('tool-call')
    if (outcome.kind === 'tool-call') expect(outcome.name).toBe('edit')
  })

  it('对象本身不完整时仍然判不合规，不猜参数', () => {
    const outcome = parseToolOutcome('<AWBOT_TOOL_CALL>{"name":"edit","arguments":{"file_path"', tools)
    expect(outcome.kind).toBe('invalid')
  })
})

describe('站点原生方言（DSML）翻译', () => {
  const PIPE = String.fromCharCode(65372, 65372)
  const tools = [{ name: 'edit', description: '', parameters: { type: 'object', properties: { file_path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' } }, required: ['file_path', 'old_string', 'new_string'] } }]
  const sample = '我按你的要求改：<' + PIPE + 'DSML' + PIPE + 'invoke name="edit">'
    + '<' + PIPE + 'DSML' + PIPE + 'parameter name="file_path" string="true">C:/site/index.html</' + PIPE + 'DSML' + PIPE + 'parameter>'
    + '<' + PIPE + 'DSML' + PIPE + 'parameter name="old_string" string="true">A2A供需平台</' + PIPE + 'DSML' + PIPE + 'parameter>'
    + '<' + PIPE + 'DSML' + PIPE + 'parameter name="new_string" string="true">AI社交</' + PIPE + 'DSML' + PIPE + 'parameter>'
    + '</' + PIPE + 'DSML' + PIPE + 'invoke>'

  it('识别出调用名与参数', () => {
    const calls = parseDsmlCalls(sample)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.name).toBe('edit')
    expect(calls[0]?.arguments).toEqual({ file_path: 'C:/site/index.html', old_string: 'A2A供需平台', new_string: 'AI社交' })
  })

  it('没有我们的标记时也能交回 tool_calls（harness 才会真去改文件）', () => {
    const outcome = parseToolOutcome(sample, tools)
    expect(outcome.kind).toBe('tool-call')
    if (outcome.kind === 'tool-call') {
      const args = JSON.parse(outcome.argumentsJson) as { new_string: string }
      expect(args.new_string).toBe('AI社交')
    }
  })

  it('方言里没有的调用名不误判成功，按文本返回', () => {
    const unknown = '<' + PIPE + 'DSML' + PIPE + 'invoke name="nope"><' + PIPE + 'DSML' + PIPE + 'parameter name="a" string="true">x</' + PIPE + 'DSML' + PIPE + 'parameter></' + PIPE + 'DSML' + PIPE + 'invoke>'
    expect(parseToolOutcome(unknown, tools).kind).toBe('text')
  })
})

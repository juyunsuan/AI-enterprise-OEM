/**
 * 工具伪协议：网页模型没有原生 function calling，DSH 的 Agent 循环又**必须**拿到 `tool_calls`
 * （它没有任何文本协议降级路径），所以协议在这一层实现并严格校验。
 *
 * 校验只做子集（type/properties/required/enum/items/nullable）。子集之外的关键字（如
 * `additionalProperties`）不假装支持：多余参数由 DSH 侧工具模式校验拦下。我们只保证名字存在、
 * 必填齐全、类型正确——因为 DSH 对坏 `arguments` **不抛错**，会把原文当参数交给工具
 * （`core/tools/src/batch.ts`），所以这一层必须自己拦住。
 */

/** DSH 下发的中立工具描述（名字、说明、JSON Schema 参数）。 */
export interface ToolDescriptor {
  readonly name: string
  readonly description: string
  readonly parameters: unknown
}

/** 解析产物：一次工具调用，或纯文本回答，或不合规需重试。 */
export type ToolOutcome =
  | { readonly kind: 'tool-call'; readonly name: string; readonly argumentsJson: string }
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'invalid'; readonly reason: string }

/** 协议标记：与参考实现的标记块同思路，模型容易遵守，也便于定位解析。 */
const OPEN = '<AWBOT_TOOL_CALL>'
const CLOSE = '</AWBOT_TOOL_CALL>'
const BACKSLASH = String.fromCharCode(92)

/**
 * 渲染进载荷的工具说明。
 * @param tools - 本轮可用工具。
 * @returns 追加到载荷尾部的协议段落文本；无工具时为空串。
 */
/** 完整 schema 塞得下就塞；塞不下退化成"名字+参数签名"，别让工具清单把输入框吃满。 */
const FULL_SCHEMA_BUDGET = 3000
const MAX_FIELDS_LISTED = 8

function briefType(schema: unknown): string {
  if (schema === null || typeof schema !== 'object') return 'any'
  const record = schema as Record<string, unknown>
  if (typeof record.type === 'string') return record.type
  if (Array.isArray(record.type)) return record.type.join('|')
  if (Array.isArray(record.oneOf)) return 'oneOf'
  return 'any'
}

function briefSignature(tool: ToolDescriptor): string {
  const parameters = tool.parameters
  const record = parameters !== null && typeof parameters === 'object' ? parameters as Record<string, unknown> : {}
  const props = record.properties
  if (props === null || typeof props !== 'object' || Array.isArray(props)) return tool.name
  const required = Array.isArray(record.required) ? record.required as unknown[] : []
  const fields = Object.entries(props as Record<string, unknown>).map(([name, child]) => {
    const marked = child !== null && typeof child === 'object' && (child as Record<string, unknown>).required === true
    const optional = required.includes(name) || marked ? '' : '?'
    return name + ':' + briefType(child) + optional
  })
  const shown = fields.slice(0, MAX_FIELDS_LISTED).join(', ')
  return tool.name + '(' + shown + (fields.length > MAX_FIELDS_LISTED ? ', …' : '') + ')'
}

export function renderToolProtocol(tools: readonly ToolDescriptor[]): string {
  if (tools.length === 0) return ''
  const full = JSON.stringify(tools.map(tool => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  })))
  // 清单只是告诉模型"有什么可用"；参数仍按完整模式校验，超预算时只留签名。
  const listing = full.length <= FULL_SCHEMA_BUDGET
    ? full
    : tools.map(tool => briefSignature(tool) + ' // ' + tool.description.slice(0, 90)).join('\n')
  return [
    '',
    '',
    '你可以调用下列工具来完成编辑与执行任务。',
    '需要调用工具时：不要输出任何解释文字，只输出一段 JSON，包在标记之间：',
    OPEN,
    '{"name":"工具名","arguments":{...}}',
    CLOSE,
    '一次只调用一个工具；`arguments` 必须严格符合该工具的模式（必填参数不能省略）：',
    '工具执行结果会在下一轮回给你：拿到结果后如果已经够用，就用自然语言给出简短结论，不要再重复同一个调用。',
    listing,
    '不需要工具时，直接正常回答，不要输出上述标记。',
  ].join('\n')
}

function escapeLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, BACKSLASH + '$&')
}

/**
 * 从定位关键字前的最后一个左花括号起做括号配对，取出完整 JSON 对象。
 *
 * 字符串内部的括号与转义不计入深度；只截到 `"arguments":` 那种半截片段会让 `JSON.parse`
 * 必然失败，把本可恢复的输出误判成协议不合规。
 * @param text - 模型输出。
 * @param marker - 定位关键字。
 * @returns 完整对象文本；找不到时 undefined。
 */
export function balancedObjectAfter(text: string, marker: string): string | undefined {
  const at = text.indexOf(marker)
  if (at < 0) return undefined
  const start = text.lastIndexOf('{', at)
  if (start < 0) return undefined
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index += 1) {
    const ch = text[index] ?? ''
    if (inString) {
      if (escaped) escaped = false
      else if (ch === BACKSLASH) escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return text.slice(start, index + 1)
    }
  }
  return undefined
}

/** 剥掉候选文本首尾残留的标记：站点可能只吐出开始标记（流被截断）或把标记渲染成可见文本。 */
function unwrapMarkers(value: string): string {
  let out = value.trim()
  if (out.startsWith(OPEN)) out = out.slice(OPEN.length).trim()
  if (out.endsWith(CLOSE)) out = out.slice(0, -CLOSE.length).trim()
  // 被 HTML 转义或写成行内代码时，标记会以 &lt; 形式留在头部
  if (out.startsWith('<') && !out.startsWith('{')) {
    const brace = out.indexOf('{')
    if (brace > 0) out = out.slice(brace).trim()
  }
  return out
}

/** 取被标记包裹的 JSON 文本；没有标记时退回找裸对象。 */
function extractCandidate(text: string): string | undefined {
  const pattern = new RegExp(escapeLiteral(OPEN) + '(' + '[\\s\\S]*?)' + escapeLiteral(CLOSE), 'g')
  const matches = [...text.matchAll(pattern)]
  const picked = matches.length > 0 ? matches[matches.length - 1]?.[1] : undefined
  if (typeof picked === 'string' && picked.trim() !== '') return picked.trim()
  // 有开始标记但没有闭合标记（流被站点截断常见）：从标记之后取第一个平衡对象
  const openAt = text.lastIndexOf(OPEN)
  if (openAt >= 0) {
    const tail = text.slice(openAt + OPEN.length)
    const balanced = balancedObjectAfter(tail, '"name"')
    if (balanced !== undefined) return balanced
    const first = tail.indexOf('{')
    if (first >= 0) return unwrapMarkers(tail.slice(first))
  }
  return balancedObjectAfter(text, '"name"')
}

/** 剥掉代码围栏：模型常把 JSON 包进 ```json 里。 */
function stripFence(value: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/u.exec(value.trim())
  return (fenced?.[1] ?? value).trim()
}

/**
 * 把 harness 侧的工具模式归一成标准 JSON Schema。
 *
 * DSH 的内置工具（如 `str_replace_editor`）写的是属性内 `required: true` 与
 * `oneOf: [{type:'string'}, {type:'null'}]`。本文件只认顶层 `required` 列表与 `type`，
 * 不归一就会放过缺必填参数的调用——工具执行失败，用户侧只看到"模型说了但没做"。
 * @param schema - 原始模式。
 * @returns 归一后的模式（不修改入参）。
 */
export function normalizeSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(item => normalizeSchema(item))
  if (typeof schema !== 'object' || schema === null) return schema
  const record = schema as Record<string, unknown>
  const out: Record<string, unknown> = {}
  const required: string[] = Array.isArray(record.required) ? [...(record.required as string[])] : []

  for (const [key, value] of Object.entries(record)) {
    if (key === 'properties' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const children = value as Record<string, unknown>
      const props: Record<string, unknown> = {}
      for (const [name, child] of Object.entries(children)) {
        const normalized = normalizeSchema(child)
        if (normalized !== null && typeof normalized === 'object' && !Array.isArray(normalized)) {
          const entry = normalized as Record<string, unknown>
          if (entry.required === true) {
            required.push(name)
            const { required: _drop, ...rest } = entry
            props[name] = rest
            continue
          }
        }
        props[name] = normalized
      }
      out.properties = props
      continue
    }
    if (key === 'items') {
      out.items = normalizeSchema(value)
      continue
    }
    // oneOf/anyOf 里只有"某类型 + null"时，本文件的 type 数组就能表达，省下看不懂的分支。
    if (key === 'oneOf' || key === 'anyOf') {
      const branches = Array.isArray(value) ? value : []
      const types = branches
        .filter(branch => branch !== null && typeof branch === 'object' && typeof (branch as Record<string, unknown>).type === 'string')
        .map(branch => (branch as Record<string, unknown>).type as string)
      const allowsNull = branches.some(branch => branch === null || (branch !== null && typeof branch === 'object' && (branch as Record<string, unknown>).type === 'null'))
      if (types.length > 0) {
        out.type = allowsNull && !types.includes('null') ? [...types, 'null'] : types
        continue
      }
      continue
    }
    out[key] = value
  }
  if (required.length > 0) out.required = required
  return out
}

/**
 * JSON Schema 子集校验。
 * @param schema - 工具参数模式。
 * @param value - 待校验的值。
 * @param trail - 内部用：错误定位路径。
 * @returns 第一个不合规项的说明；全部合规返回 undefined。
 */
export function validateSchema(schema: unknown, value: unknown, trail = '$'): string | undefined {
  if (typeof schema !== 'object' || schema === null) return '工具没有可用的参数模式，拒绝执行'
  const record = schema as Record<string, unknown>
  const types = Array.isArray(record.type) ? record.type : [record.type]
  if (record.nullable === true && value === null) return undefined
  if (record.type !== undefined && !types.some(entry => matchesType(entry, value))) {
    return trail + ' 类型不符：期望 ' + types.filter(entry => typeof entry === 'string').join('|')
  }
  if (Array.isArray(record.enum)
    && !record.enum.some((option: unknown) => JSON.stringify(option) === JSON.stringify(value))) {
    return trail + ' 取值不在允许列表内'
  }
  if (Array.isArray(value)) {
    if (record.items === undefined) return undefined
    for (let index = 0; index < value.length; index += 1) {
      const issue = validateSchema(record.items, value[index], trail + '[' + String(index) + ']')
      if (issue !== undefined) return issue
    }
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const source = value as Record<string, unknown>
  const required = Array.isArray(record.required) ? (record.required as unknown[]) : []
  for (const key of required) {
    if (typeof key === 'string' && source[key] === undefined) return trail + '.' + key + ' 缺少必填参数'
  }
  const properties = record.properties as Record<string, unknown> | undefined
  if (properties !== undefined) {
    for (const [key, child] of Object.entries(properties)) {
      if (source[key] === undefined) continue
      const issue = validateSchema(child, source[key], trail + '.' + key)
      if (issue !== undefined) return issue
    }
  }
  return undefined
}

function matchesType(expected: unknown, value: unknown): boolean {
  switch (expected) {
    case 'string': return typeof value === 'string'
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'integer': return typeof value === 'number' && Number.isInteger(value)
    case 'boolean': return typeof value === 'boolean'
    case 'array': return Array.isArray(value)
    case 'object': return typeof value === 'object' && value !== null && !Array.isArray(value)
    case 'null': return value === null
    default: return true
  }
}


/**
 * 修复网页模型常见的非法 JSON：Windows 路径里的单个反斜杠（`E:\官网`）会让 JSON.parse 直接失败。
 * 只处理"转义符本身不合法"这一类，不猜内容。
 * @param text - 标记内的原始 JSON 文本。
 * @returns 可解析文本（尽量修复）与原串。
 */
export function repairJson(text: string): { readonly repaired: string; readonly changed: boolean } {
  const BS = String.fromCharCode(92)
  const valid = 'bsunrtf/' + String.fromCharCode(92) + String.fromCharCode(34)
  let out = ''
  let changed = false
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index] ?? ''
    if (ch !== BS) {
      out += ch
      continue
    }
    const next = text[index + 1] ?? ''
    if (valid.includes(next)) {
      out += ch + next
      index += 1
      continue
    }
    // 非法转义：把单个反斜杠补成合法的双反斜杠
    out += BS + BS
    changed = true
  }
  return { repaired: out, changed }
}


/**
 * 解析 DeepSeek 网页自己吐出的原生工具调用方言（DSML）。
 *
 * 实测 2026-11-24：同一份工具清单下，站点有时会用它自己的格式回复，形如
 *   ＜｜｜DSML｜｜invoke name="edit"＞ … ＜｜｜DSML｜｜parameter name="file_path" string="true"＞…＜／｜｜DSML｜｜parameter＞ … ＜／｜｜DSML｜｜invoke＞
 * 这不是"回答内容"，而是工具调用——翻译不成 `tool_calls`，harness 就以为模型只说了话，
 * 用户看到的正是"答应了但没做任何修改"。
 * @param text - 模型输出全文。
 * @returns 解析出的调用列表；没有 DSML 片段时为空。
 */
export function parseDsmlCalls(text: string): { name: string; arguments: Record<string, unknown> }[] {
  const out: { name: string; arguments: Record<string, unknown> }[] = []
  // 不依赖站点那个特殊分隔符到底是哪个码位：按 invoke/parameter 的结构匹配，宽容但不越权解读。
  const invokeRe = new RegExp(String.raw`invoke\s+name="([^"]+)"([\s\S]*?)(?=(?:\S*)?\/invoke|$)`, 'gu')
  // 参数块：name="x" 属性…>值，值取到下一个标签起始为止（不依赖站点分隔符码位）
  const paramRe = new RegExp(String.raw`name="([^"]+)"([^>]*)>([\s\S]*?)(?=<)`, 'gu')
  for (const match of text.matchAll(invokeRe)) {
    const name = match[1] ?? ''
    const body = match[2] ?? ''
    const args: Record<string, unknown> = {}
    for (const param of body.matchAll(paramRe)) {
      const key = param[1] ?? ''
      const attrs = param[2] ?? ''
      const raw = (param[3] ?? '').trim()
      if (key === '' || raw === '') continue
      if (attrs.includes('string="true"')) args[key] = raw
      else if (raw.startsWith('{') || raw.startsWith('[')) {
        try {
          args[key] = JSON.parse(raw)
        } catch {
          args[key] = raw
        }
      } else if (raw === 'true' || raw === 'false') args[key] = raw === 'true'
      else if (raw !== '' && Number.isFinite(Number(raw))) args[key] = Number(raw)
      else args[key] = raw
    }
    if (name !== '') out.push({ name, arguments: args })
  }
  return out
}

/**
 * 从模型输出里解析一次工具调用。
 * @param text - 本轮模型完整输出。
 * @param tools - 本轮可用工具（决定名字与参数模式）。
 * @returns `tool-call`（已通过模式校验）、`text`（没有调用意图）或 `invalid`（必须重试）。
 */
export function parseToolOutcome(text: string, tools: readonly ToolDescriptor[]): ToolOutcome {
  const candidate = extractCandidate(text)
  if (candidate === undefined) {
    // 没有我们的标记时，再看是不是站点用自己的方言发了调用（DeepSeek 网页实测会出现）
    const dsml = parseDsmlCalls(text).find(item => item.name !== '')
    const matched = dsml !== undefined ? tools.find(tool => tool.name === dsml.name) : undefined
    if (dsml !== undefined && matched !== undefined) {
      const issue = validateSchema(matched.parameters, dsml.arguments)
      if (issue === undefined) {
        return { kind: 'tool-call', name: dsml.name, argumentsJson: JSON.stringify(dsml.arguments) }
      }
      return { kind: 'invalid', reason: '站点原生工具调用不符合模式：' + issue }
    }
    return { kind: 'text', text: stripMarkers(text) }
  }
  const raw = unwrapMarkers(stripFence(candidate))
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error: unknown) {
    // Windows 路径里的单反斜杠会让 JSON 解析失败，先按规则修一次再判不合规。
    const fixed = repairJson(raw)
    try {
      parsed = JSON.parse(fixed.repaired)
    } catch {
      return { kind: 'invalid', reason: '工具调用不是合法 JSON：' + (error instanceof Error ? error.message : '') }
    }
  }
  if (Array.isArray(parsed)) return { kind: 'invalid', reason: '工具调用必须是对象，收到数组' }
  if (typeof parsed !== 'object' || parsed === null) return { kind: 'invalid', reason: '工具调用不是对象' }
  const entry = parsed as Record<string, unknown>
  const name = typeof entry.name === 'string' ? entry.name : ''
  const tool = tools.find(item => item.name === name)
  if (tool === undefined) return { kind: 'invalid', reason: '调用了本轮不存在的工具：' + (name || '(空)') }
  const args = entry.arguments
  if (args === undefined) return { kind: 'invalid', reason: '工具调用缺少 arguments' }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    return { kind: 'invalid', reason: 'arguments 必须是对象' }
  }
  const issue = validateSchema(tool.parameters, args)
  if (issue !== undefined) return { kind: 'invalid', reason: 'arguments 不符合工具模式：' + issue }
  return { kind: 'tool-call', name, argumentsJson: JSON.stringify(args) }
}

/** 去掉协议标记，避免标记泄漏进用户可见正文。 */
export function stripMarkers(text: string): string {
  return text.split(OPEN).join('').split(CLOSE).join('').trim()
}

/**
 * 把请求体里的工具归一成描述符。
 * @param tools - DSH 中立形态（平铺 `name`）或 OpenAI 形态（`{type:'function',function:{…}}`）。
 * @returns 有名字的工具描述列表；无名项跳过。
 */
export function toDescriptors(tools: readonly unknown[]): ToolDescriptor[] {
  const out: ToolDescriptor[] = []
  for (const item of tools) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    const inner = (typeof record.function === 'object' && record.function !== null
      ? record.function
      : record) as Record<string, unknown>
    const name = typeof inner.name === 'string' ? inner.name : ''
    if (name === '') continue
    out.push({
      name,
      description: typeof inner.description === 'string' ? inner.description : '',
      // 归一后既用于渲染给模型，也用于校验，保证"模型看到的"和"我们检查的"是同一份约束。
      parameters: normalizeSchema(inner.parameters ?? inner.input_schema ?? { type: 'object', properties: {} }),
    })
  }
  return out
}

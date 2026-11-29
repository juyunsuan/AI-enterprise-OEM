/**
 * 真闭环自检：模型 → 工具调用 → **真的把文件改了**。
 *
 * 光看 HTTP 200 与 `finish_reason: tool_calls` 不够：用户要的是"DSH 真的去处理了"，
 * 所以这里拿着模型返回的调用去执行真实的文件编辑，再把结果回灌一轮，最后用文件内容自证。
 *
 * 运行：node --experimental-transform-types scripts/gateway-coding-loop.mts
 * 前置：客户端已启动（网关在 127.0.0.1，端口与 key 从插件数据目录读）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const record = JSON.parse(readFileSync(join(dshHome, 'awbotdsh-browser', 'web-model-gateway.json'), 'utf8')) as { port: number; token: string }
const base = `http://127.0.0.1:${String(record.port)}/v1`

const dir = join(tmpdir(), 'awb-coding-loop')
mkdirSync(dir, { recursive: true })
const file = join(dir, 'demo.txt')
const before = '# 部署脚本\n# TODO: 把这里改成调用 deploy.sh\n'
writeFileSync(file, before, 'utf8')

/** 与 harness 内置工具同形状：属性内 required: true、oneOf 允许 null。 */
const tools = [{
  name: 'str_replace_editor',
  description: '查看、创建或修改文件。要真正改动文件必须调用本工具，不要只描述计划。',
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', required: true, enum: ['view', 'create', 'str_replace', 'insert'], description: '操作类型' },
      path: { type: 'string', required: true, description: '文件绝对路径' },
      old_str: { oneOf: [{ type: 'string' }, { type: 'null' }], description: 'str_replace 要被替换的原文' },
      new_str: { oneOf: [{ type: 'string' }, { type: 'null' }], description: 'str_replace 替换成的新文本' },
      file_text: { oneOf: [{ type: 'string' }, { type: 'null' }], description: 'create 的文件内容' },
    },
  },
}]

async function ask(messages: unknown[]): Promise<{ text: string; calls: { name: string; arguments: string }[] }> {
  const res = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + record.token, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'web-deepseek', messages, tools, stream: false }),
  })
  const body = await res.json() as {
    error?: { message?: string }
    choices?: { finish_reason?: string; message?: { content?: string; tool_calls?: { function?: { name?: string; arguments?: string } }[] } }[]
  }
  if (body.error !== undefined) throw new Error('网关报错：' + String(body.error.message))
  const message = body.choices?.[0]?.message ?? {}
  return {
    text: typeof message.content === 'string' ? message.content : '',
    calls: (message.tool_calls ?? []).map(item => ({ name: item.function?.name ?? '', arguments: item.function?.arguments ?? '' })),
  }
}

/** 像 harness 那样真的执行工具，并把执行结果作为文本返回。 */
function execute(call: { name: string; arguments: string }): string {
  const args = JSON.parse(call.arguments) as Record<string, string | undefined>
  const target = String(args.path || '')
  if (!existsSync(target) && args.command !== 'create') return '失败：目标不存在 ' + target
  if (args.command === 'str_replace') {
    const content = readFileSync(target, 'utf8')
    const oldText = String(args.old_str ?? '')
    if (oldText === '' || !content.includes(oldText)) return '失败：old_str 在文件里找不到'
    writeFileSync(target, content.replace(oldText, String(args.new_str ?? '')), 'utf8')
    return '已替换 ' + target
  }
  if (args.command === 'create') {
    writeFileSync(target, String(args.file_text ?? ''), 'utf8')
    return '已写入 ' + target
  }
  if (args.command === 'view') return readFileSync(target, 'utf8')
  return '失败：没有执行该命令 ' + String(args.command)
}

console.log('网关:', base, '| 目标文件已置为:', JSON.stringify(before))
const first = await ask([
  { role: 'user', content: '把 ' + file + ' 里的「TODO: 把这里改成调用 deploy.sh」整行替换成「DEPLOY: 调用 deploy.sh」，用 str_replace_editor 工具真正改掉文件。' },
])
console.log('第一轮 正文:', JSON.stringify(first.text.slice(0, 80)))
console.log('第一轮 工具调用:', JSON.stringify(first.calls))

if (first.calls.length === 0) {
  console.log('结论：模型没有发起工具调用 → DSH 无从执行，文件不会被改。需要收紧工具协议提示。')
  process.exitCode = 1
} else {
  const results = first.calls.map(call => {
    const output = execute(call)
    console.log('执行:', call.name, call.arguments.slice(0, 120), '=>', output)
    return output
  })
  const after = readFileSync(file, 'utf8')
  const changed = after !== before
  console.log('第二轮前文件内容:', JSON.stringify(after))
  console.log('结论：', changed ? '文件确实被改了 ✅' : '文件没变 ❌')
  const second = await ask([
    { role: 'user', content: '把 ' + file + ' 里的「TODO: 把这里改成调用 deploy.sh」整行替换成「DEPLOY: 调用 deploy.sh」，用 str_replace_editor 工具真正改掉文件。' },
    { role: 'assistant', content: first.text || '' },
    ...first.calls.map((call, index) => ({ role: 'tool', content: results[index] ?? '' })),
  ])
  console.log('第二轮 正文:', JSON.stringify(second.text.slice(0, 120)))
  console.log('第二轮 还有工具调用吗:', JSON.stringify(second.calls.map(item => item.name)))
  process.exitCode = changed ? 0 : 1
}

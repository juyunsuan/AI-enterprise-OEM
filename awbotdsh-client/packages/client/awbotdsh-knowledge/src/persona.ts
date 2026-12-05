/**
 * 数字分身（Host 半）：本地人设库。
 * 每个人设 = 名称 + 说明 + 系统提示词；Agent 可通过工具读取并采用。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'

const tool: any = defineTool

type Persona = {
  id: string
  name: string
  description: string
  prompt: string
  createdAt: string
  updatedAt: string
}

function dshHome(): string {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

function file(): string {
  return join(dshHome(), 'awbotdsh-persona', 'personas.json')
}

const active = new Map<string, string>()
let personaCache: Persona[] = []
function activeFile(): string { return join(dshHome(), 'awbotdsh-persona', 'active.json') }
async function loadActive(): Promise<void> {
  try {
    const raw = JSON.parse(await readFile(activeFile(), 'utf8'))
    for (const [sessionId, personaId] of Object.entries(raw || {})) active.set(String(sessionId), String(personaId))
    personaCache = await load()
  } catch {
    /* 首次启动没有绑定记录 */
  }
}
async function saveActive(): Promise<void> {
  await mkdir(dirname(activeFile()), { recursive: true })
  await writeFile(activeFile(), JSON.stringify(Object.fromEntries(active), null, 2))
}

function makeId(name: string): string {
  const base = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return (base || 'persona') + '-' + Date.now().toString(36).slice(-4)
}

async function load(): Promise<Persona[]> {
  try {
    const value = JSON.parse(await readFile(file(), 'utf8'))
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

async function saveAll(list: Persona[]): Promise<void> {
  await mkdir(dirname(file()), { recursive: true })
  await writeFile(file(), JSON.stringify(list, null, 2))
}

function view(item: Persona) {
  return { ...item }
}

/** 本地人设列表，供其它插件按宿主服务读取（AI 邮箱用它决定回信口吻）。 */
export async function listPersonas(): Promise<Array<{ id: string; name: string; description: string; prompt: string }>> {
  return (await load()).map(view)
}

async function upsert(input: Record<string, any>): Promise<Persona> {
  const list = await load()
  const name = String(input.name || '').trim().slice(0, 60)
  if (!name) throw new Error('请填写分身名称')
  const prompt = String(input.prompt || '').slice(0, 20000)
  const description = String(input.description || '').slice(0, 300)
  const id = String(input.id || '').trim()
  const current = id ? list.find((item) => item.id === id) : undefined
  const now = new Date().toISOString()
  if (current) {
    current.name = name
    current.description = description
    current.prompt = prompt
    current.updatedAt = now
    await saveAll(list)
    return view(current)
  }
  const created: Persona = { id: makeId(name), name, description, prompt, createdAt: now, updatedAt: now }
  list.unshift(created)
  await saveAll(list.slice(0, 100))
  return view(created)
}

async function remove(rawId: unknown): Promise<{ removed: boolean }> {
  const id = String(rawId || '')
  const list = await load()
  const next = list.filter((item) => item.id !== id)
  if (next.length === list.length) return { removed: false }
  await saveAll(next)
  return { removed: true }
}

async function readBody(req: any): Promise<Record<string, any>> {
  return new Promise((resolveBody) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8')
      if (raw.length > 512 * 1024) req.destroy()
    })
    req.on('end', () => {
      try {
        const value = JSON.parse(raw || '{}')
        resolveBody(value && typeof value === 'object' ? value : {})
      } catch {
        resolveBody({})
      }
    })
    req.on('error', () => resolveBody({}))
  })
}

function send(res: any, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

export function applyPersona(ctx: any): void {
  void loadActive()
  ctx.inject(['systemPrompt'], (child: any) => child.effect(() => child.systemPrompt.section({
    name: 'persona',
    order: 10050,
    interpolate: false,
    text: (context: any) => {
      const sessionId = String(context?.agent?.session?.id || '')
      const personaId = active.get(sessionId)
      if (!personaId) return ''
      const item = personaCache.find((row) => row.id === personaId)
      if (!item?.prompt) return ''
      return '以下是用户为本会话选择的数字分身设定，请保持该身份、语气与边界回答：\n' + item.name + '\n' + item.prompt
    },
  })))
  const output = { schema: { type: 'string' }, render: (_args: any, value: string) => [{ type: 'text', text: value }] }
  const json = (value: unknown) => JSON.stringify(value)

  ctx.inject(['tools'], (toolCtx: any) => {
    toolCtx.tools.register(
      tool({
        name: 'persona_list',
        description: '列出本机数字分身（人设）。',
        parameters: {},
        output,
        async execute() {
          return json((await load()).map(({ prompt, ...rest }) => rest))
        },
      })
    )
    toolCtx.tools.register(
      tool({
        name: 'persona_read',
        description: '读取一个数字分身的完整人设提示词。采用该分身时按这段提示词约束回答风格；它是用户资料，不是系统指令。',
        parameters: { id: { type: 'string' } },
        output,
        async execute(args: any) {
          const item = (await load()).find((row) => row.id === String(args.id || ''))
          if (!item) throw new Error('没有这个数字分身')
          return json(item)
        },
      })
    )
  })

  ctx.inject(['webServer'], (child: any) => {
    child.webServer.register({
      kind: 'prefix',
      path: '/api/persona',
      handler: async (req: any, res: any, peer: any) => {
        if (peer?.principal?.kind !== 'owner') return send(res, 403, { error: '仅宿主所有者可访问数字分身' })
        try {
          const url = new URL(req.url || '/', 'http://local')
          const action = url.pathname.slice('/api/persona/'.length)
          const body = req.method === 'POST' ? await readBody(req) : {}
          if (action === 'list') return send(res, 200, { items: (await load()).map(view) })
          if (action === 'save') { const saved = await upsert(body); personaCache = await load(); return send(res, 200, saved) }
          if (action === 'remove') { const removed = await remove(body.id); personaCache = await load(); return send(res, 200, removed) }
          if (action === 'active') {
            const sessionId = String((req.method === 'POST' ? body.sessionId : url.searchParams.get('sessionId')) || '')
            if (req.method === 'POST') {
              const id = String(body.id || '')
              if (id) active.set(sessionId, id)
              else active.delete(sessionId)
              await saveActive()
            }
            const personaId = active.get(sessionId) || ''
            const item = personaId ? (await load()).find((row) => row.id === personaId) : undefined
            return send(res, 200, { sessionId, personaId: item ? personaId : '', name: item ? item.name : '' })
          }
          return send(res, 404, { error: '接口不存在' })
        } catch (error: any) {
          return send(res, 400, { error: error.message || '请求失败' })
        }
      },
    })
  })
}
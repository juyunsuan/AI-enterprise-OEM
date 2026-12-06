import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apply } from '../src/media/index.js'

let server: ReturnType<typeof createServer>
let baseUrl = ''
let home = ''
let definitions: any[] = []
let skills: any[] = []
const requests: Array<{ method: string; path: string; authorization: string; body: string }> = []
const failures = new Map<string, { status: number; remaining: number }>()

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise(resolve => {
    let text = ''
    request.setEncoding('utf8')
    request.on('data', chunk => { text += chunk })
    request.on('end', () => resolve(text))
  })
}

function send(response: ServerResponse, status: number, body: unknown, contentType = 'application/json'): void {
  response.writeHead(status, { 'content-type': contentType })
  if (body instanceof Uint8Array) {
    response.end(body)
    return
  }
  response.end(typeof body === 'string' ? body : JSON.stringify(body))
}

function context(key?: string): any {
  return {
    effect: (callback: () => unknown) => callback(),
    provide: (name: string, value: unknown) => { void name; void value; return () => {} },
    tools: { register: (definition: any) => { definitions.push(definition); return () => {} } },
    skills: { register: (definition: any) => { skills.push(definition); return () => {} } },
    credentials: {
      resolve: async () => key === undefined ? undefined : { value: key },
    },
    logger: { info: () => {} },
  }
}

function tool(name: string): any {
  const definition = definitions.find(item => item.name === name)
  if (!definition) throw new Error(`missing tool ${name}`)
  return definition
}

async function run(name: string, args: Record<string, unknown> = {}): Promise<any> {
  return JSON.parse(await tool(name).execute(args, { signal: new AbortController().signal }))
}

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const path = new URL(request.url || '/', 'http://local').pathname.replace(/^\/v1/, '')
    const body = await readBody(request)
    requests.push({ method: request.method || '', path, authorization: String(request.headers.authorization || ''), body })
    const failure = failures.get(path)
    if (failure) {
      if (failure.remaining <= 1) failures.delete(path)
      else failure.remaining -= 1
      return send(response, failure.status, { error: { message: 'temporary upstream failure' } })
    }
    if (path === '/models') {
      return send(response, 200, { data: [
        { id: 'aipdd-text', aipdd: { kind: 'llm' } },
        { id: 'aipdd-image', aipdd: { kind: 'image' } },
        { id: 'aipdd-video', aipdd: { kind: 'video' } },
        { id: 'aipdd-speech', aipdd: { kind: 'audio' } },
        { id: 'aipdd-asr', aipdd: { kind: 'asr' } },
        { id: 'aipdd-embed', aipdd: { kind: 'embedding' } },
        { id: 'aipdd-decision', aipdd: { kind: 'decision' } },
      ] })
    }
    if (path === '/chat/completions') return send(response, 200, { choices: [{ message: { content: 'AIPDD 回答' } }], usage: { total_tokens: 3 } })
    if (path === '/images/generations') return send(response, 200, { data: [{ url: 'https://cdn.example/image.png' }] })
    if (path === '/images/edits') return send(response, 200, { data: [{ b64_json: Buffer.from('image-bytes').toString('base64') }] })
    if (path === '/videos') return send(response, 200, { task_id: 'video-1', status: 'queued' })
    if (path === '/videos/video-1') return send(response, 200, { task_id: 'video-1', status: 'completed', url: 'https://cdn.example/video.mp4' })
    if (path === '/audio/speech') return send(response, 200, Buffer.from('mp3-bytes'), 'audio/mpeg')
    if (path === '/embeddings') return send(response, 200, { data: [{ embedding: [0.1, 0.2] }, { embedding: [0.3, 0.4] }] })
    if (path === '/systemone') return send(response, 200, { answer: 42 })
    if (path === '/audio/transcriptions') return send(response, 200, { text: '识别结果' })
    return send(response, 404, { error: { message: `unknown ${path}` } })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('test server did not bind a port')
  baseUrl = `http://127.0.0.1:${address.port}/v1`
  process.env.AIPDD_BASE_URL = baseUrl
  const ctx = context('test-key')
  apply(ctx)
})

afterAll(async () => {
  delete process.env.AIPDD_BASE_URL
  await new Promise<void>(resolve => server.close(() => resolve()))
})

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'awbotdsh-aipdd-'))
  process.env.DSH_HOME = home
  requests.length = 0
  failures.clear()
})

afterEach(async () => {
  delete process.env.DSH_HOME
  await rm(home, { recursive: true, force: true })
})

describe('AIPDD multimodal tools', () => {
  it('registers the complete AIPDD, MediaKit and Ark capability surface', () => {
    const names = definitions.map(item => item.name)
    expect(names).toHaveLength(53)
    for (const expected of [
      'aipdd_chat', 'aipdd_image_generate', 'aipdd_image_edit', 'aipdd_video_generate',
      'volc_mediakit_catalog', 'volc_mediakit_call', 'volc_video_enhance',
      'volc_erase_subtitle_pro', 'volc_segment_scenes', 'volc_matte_portrait',
      'volc_seedance_generate', 'volc_seedream_generate', 'volc_ark_video_task',
      'compute_sources', 'compute_models', 'compute_chat', 'compute_image_generate',
      'compute_image_edit', 'compute_audio_speech', 'compute_transcribe',
      'compute_embeddings', 'compute_video_generate', 'compute_request',
    ]) expect(names).toContain(expected)
    expect(tool('aipdd_image_edit').description).toContain('/images/edits')
    expect(tool('volc_mediakit_catalog').description).toContain('98')
    expect(tool('volc_erase_subtitle_pro').description).toContain('官方文档')
  })

  it('registers a routing skill for model discovery', () => {
    const skill = skills.find(item => item.name === 'aipdd-multimodal')
    expect(skill).toBeTruthy()
    expect(skill.description).toContain('98')
    expect(skill.content).toContain('volc_mediakit_catalog')
    expect(skill.content).toContain('ARK_API_KEY')
    expect(skill.content).toContain('compute_sources')
    expect(skill.content).toContain('本系统算力广场')
  })

  it('discovers models and exposes capability groups', async () => {
    const result = await run('aipdd_capabilities')
    expect(result.configured).toBe(true)
    expect(result.models.text).toEqual(['aipdd-text'])
    expect(result.models.image).toEqual(['aipdd-image'])
    expect(result.models.video).toEqual(['aipdd-video'])
    expect(result.models.audio).toEqual(['aipdd-speech'])
    expect(result.models.asr).toEqual(['aipdd-asr'])
    expect(result.models.embedding).toEqual(['aipdd-embed'])
    expect(result.models.decision).toEqual(['aipdd-decision'])
  })

  it('calls text and embeddings with the same key', async () => {
    const chat = await run('aipdd_chat', { prompt: '你好' })
    expect(chat).toMatchObject({ model: 'aipdd-text', text: 'AIPDD 回答' })
    const embed = await run('aipdd_embeddings', { texts: ['a', 'b'] })
    expect(embed.vectors).toEqual([[0.1, 0.2], [0.3, 0.4]])
    expect(requests.every(request => request.authorization === 'Bearer test-key')).toBe(true)
  })

  it('generates and edits images', async () => {
    const generated = await run('aipdd_image_generate', { prompt: '一只猫' })
    expect(generated.images).toEqual([{ url: 'https://cdn.example/image.png' }])
    const image = join(home, 'source.png')
    await writeFile(image, Buffer.from('png'))
    const edited = await run('aipdd_image_edit', { images: [image], prompt: '改成水彩' })
    expect(edited.images[0].path).toBeTruthy()
    expect((await stat(edited.images[0].path)).isFile()).toBe(true)
    expect(requests.some(request => request.path === '/images/edits')).toBe(true)
  })

  it('submits and polls video tasks', async () => {
    const result = await run('aipdd_video_generate', { prompt: '海边日落' })
    expect(result).toMatchObject({ model: 'aipdd-video', taskId: 'video-1', status: 'completed', url: 'https://cdn.example/video.mp4' })
  })

  it('synthesizes speech to a local file', async () => {
    const result = await run('aipdd_audio_speech', { input: '你好世界' })
    expect(result.path).toBeTruthy()
    expect((await readFile(result.path)).toString()).toBe('mp3-bytes')
  })

  it('transcribes local audio and calls systemone', async () => {
    const audio = join(home, 'voice.mp3')
    await writeFile(audio, Buffer.from('audio'))
    const asr = await run('aipdd_transcribe', { path: audio, language: 'zh' })
    expect(asr.response).toEqual({ text: '识别结果' })
    const decision = await run('aipdd_systemone', { input: '判断' })
    expect(decision.response).toEqual({ answer: 42 })
  })

  it('self heals transient model discovery and explicit rate limits', async () => {
    failures.set('/models', { status: 503, remaining: 1 })
    failures.set('/chat/completions', { status: 429, remaining: 1 })
    const capabilities = await run('aipdd_capabilities')
    expect(capabilities.models.text).toEqual(['aipdd-text'])
    const chat = await run('aipdd_chat', { model: 'aipdd-text', prompt: '你好' })
    expect(chat.text).toBe('AIPDD 回答')
    expect(requests.filter(request => request.path === '/models')).toHaveLength(2)
    expect(requests.filter(request => request.path === '/chat/completions')).toHaveLength(2)
  })

  it('does not repeat a paid generation after an ambiguous server error', async () => {
    failures.set('/images/generations', { status: 503, remaining: 2 })
    await expect(run('aipdd_image_generate', { model: 'aipdd-image', prompt: '一只猫' }))
      .rejects.toThrow('HTTP 503')
    expect(requests.filter(request => request.path === '/images/generations')).toHaveLength(1)
  })

  it('reports missing credentials without leaking a key', async () => {
    definitions = []
    apply(context(undefined))
    await expect(run('aipdd_chat', { prompt: 'hi' })).rejects.toThrow('AIPDD API Key')
  })
})

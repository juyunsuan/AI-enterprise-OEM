import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { apply } from '../src/media/index.js'

let server: ReturnType<typeof createServer>
let baseUrl = ''
let home = ''
let definitions: any[] = []
const requests: Array<{ method: string; path: string; authorization: string; apiKey: string; body: Buffer }> = []
const failures = new Map<string, { status: number; remaining: number }>()
const redirects = new Map<string, string>()

function bodyOf(request: IncomingMessage): Promise<Buffer> {
  return new Promise(resolve => {
    const chunks: Buffer[] = []
    request.on('data', chunk => chunks.push(Buffer.from(chunk)))
    request.on('end', () => resolve(Buffer.concat(chunks)))
  })
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

function context(): any {
  return {
    effect: (callback: () => unknown) => callback(),
    provide: () => () => {},
    tools: { register: (definition: any) => { definitions.push(definition); return () => {} } },
    skills: { register: () => () => {} },
    credentials: { resolve: async () => ({ value: 'test-key' }) },
    logger: { info: () => {} },
  }
}

async function run(name: string, args: Record<string, unknown>): Promise<any> {
  const definition = definitions.find(item => item.name === name)
  if (!definition) throw new Error(`missing tool ${name}`)
  return JSON.parse(await definition.execute(args, { signal: new AbortController().signal }))
}

beforeAll(async () => {
  server = createServer(async (request, response) => {
    const path = new URL(request.url || '/', 'http://local').pathname
    const body = await bodyOf(request)
    requests.push({
      method: request.method || '',
      path,
      authorization: String(request.headers.authorization || ''),
      apiKey: String(request.headers['x-api-key'] || ''),
      body,
    })
    const redirect = redirects.get(path)
    if (redirect) {
      redirects.delete(path)
      response.writeHead(302, { location: redirect })
      response.end()
      return
    }
    const failure = failures.get(path)
    if (failure) {
      if (failure.remaining <= 1) failures.delete(path)
      else failure.remaining -= 1
      return send(response, failure.status, { success: false, error: { code: 'Temporary', message: 'temporary upstream failure' } })
    }
    if (path === '/ark/v3/contents/generations/tasks') return send(response, 200, { id: 'cgt-1' })
    if (path === '/ark/v3/contents/generations/tasks/cgt-1') {
      return send(response, 200, { id: 'cgt-1', status: 'succeeded', content: { video_url: 'https://cdn.example/seedance.mp4' } })
    }
    if (path === '/ark/v3/images/generations') return send(response, 200, { data: [{ url: 'https://cdn.example/seedream.png' }] })
    const normalized = path.replace(/^\/v1/, '')
    if (normalized === '/tools-sync/request-media-upload-url') {
      return send(response, 200, {
        success: true,
        task_id: 'upload-task',
        result: {
          file_id: 'file-123',
          method: 'PUT',
          upload_headers: [{ key: 'Content-Type', value: 'video/mp4' }],
          upload_url: `${baseUrl.replace(/\/v1$/, '')}/upload/file-123`,
        },
      })
    }
    if (normalized === '/upload/file-123') return send(response, 200, { ok: true })
    if (normalized === '/newapi/v1/models' || normalized === '/plaza/v1/models') {
      const plaza = normalized.startsWith('/plaza')
      return send(response, 200, {
        object: 'list',
        data: [
          { id: 'gpt-test', object: 'model', owned_by: 'openai', ...(plaza ? { display_name: 'GPT Test', endpoints: ['/chat/completions'], billing_unit: 'token' } : {}) },
          { id: 'flux-test', object: 'model', owned_by: 'flux', ...(plaza ? { display_name: 'Flux Test', endpoints: ['/images/generations'], billing_unit: 'image', discount_rate: 0.8 } : {}) },
          { id: 'text-embedding-test', object: 'model', owned_by: 'openai', ...(plaza ? { endpoints: ['/embeddings'], billing_unit: 'token' } : {}) },
          { id: 'whisper-test', object: 'model', owned_by: 'openai', ...(plaza ? { endpoints: ['/audio/transcriptions'], billing_unit: 'second' } : {}) },
          { id: 'tts-test', object: 'model', owned_by: 'openai', ...(plaza ? { endpoints: ['/audio/speech'], billing_unit: 'call' } : {}) },
          { id: 'sora-test', object: 'model', owned_by: 'openai', ...(plaza ? { endpoints: ['/videos'], billing_unit: 'second' } : {}) },
        ],
      })
    }
    if (normalized === '/newapi/v1/chat/completions') return send(response, 200, { choices: [{ message: { content: 'NewAPI 回答' } }], usage: { total_tokens: 4 } })
    if (normalized === '/plaza/v1/chat/completions') return send(response, 200, { choices: [{ message: { content: '算力广场回答' } }], usage: { total_tokens: 5 } })
    if (normalized === '/plaza/v1/images/generations') return send(response, 200, { data: [{ url: 'https://cdn.example/plaza.png' }] })
    if (normalized === '/newapi/v1/embeddings') return send(response, 200, { data: [{ embedding: [0.5, 0.6] }] })
    if (normalized === '/newapi/v1/rerank') return send(response, 200, { results: [{ index: 0, relevance_score: 0.9 }] })
    if (normalized === '/newapi/v1/videos') return send(response, 200, { task_id: 'newapi-video-1', status: 'queued' })
    if (normalized === '/newapi/v1/videos/newapi-video-1') return send(response, 200, { task_id: 'newapi-video-1', status: 'completed', video_url: 'https://cdn.example/newapi.mp4' })
    if (normalized === '/newapi/v1/audio/speech') {
      response.writeHead(200, { 'content-type': 'audio/mpeg' })
      response.end(Buffer.from('newapi-mp3'))
      return
    }
    if (normalized === '/newapi/v1/audio/transcriptions') return send(response, 200, { text: 'NewAPI 识别结果' })
    if (normalized === '/tools/enhance-video' || normalized === '/tools/segment-scenes') {
      return send(response, 200, { success: true, task_id: 'enhance-1', request_id: 'request-1' })
    }
    if (normalized === '/tools/enhance-video-generative') {
      return send(response, 200, { success: true, task_id: 'gen-1', request_id: 'request-2' })
    }
    if (normalized === '/tasks/enhance-1') {
      return send(response, 200, { success: true, task_id: 'enhance-1', status: 'completed', result: { video_url: 'https://cdn.example/enhanced.mp4' } })
    }
    if (normalized === '/tasks/gen-1') {
      return send(response, 200, { success: true, task_id: 'gen-1', status: 'completed', result: { video_url: 'https://cdn.example/generative.mp4' } })
    }
    return send(response, 404, { success: false, error: { code: 'NotFound', message: path } })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('test server did not bind a port')
  baseUrl = `http://127.0.0.1:${address.port}/v1`
  process.env.VOLCENGINE_MEDIAKIT_BASE_URL = baseUrl
  process.env.ARK_BASE_URL = `http://127.0.0.1:${address.port}/ark/v3`
  process.env.PLATFORM_API_BASE = `http://127.0.0.1:${address.port}/plaza/v1`
  process.env.PLATFORM_API_KEY = 'ek_test'
  process.env.NEWAPI_BASE_URL = `http://127.0.0.1:${address.port}/newapi`
  process.env.NEWAPI_API_KEY = 'newapi-test-key'
  apply(context())
})

afterAll(async () => {
  delete process.env.VOLCENGINE_MEDIAKIT_BASE_URL
  delete process.env.ARK_BASE_URL
  delete process.env.PLATFORM_API_BASE
  delete process.env.PLATFORM_API_KEY
  delete process.env.NEWAPI_BASE_URL
  delete process.env.NEWAPI_API_KEY
  await new Promise<void>(resolve => server.close(() => resolve()))
})

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'awbotdsh-volc-'))
  process.env.DSH_HOME = home
  requests.length = 0
  failures.clear()
  redirects.clear()
})

afterEach(async () => {
  delete process.env.DSH_HOME
  await rm(home, { recursive: true, force: true })
})

describe('Volcengine MediaKit enhancement tools', () => {
  it('reports configured capabilities', async () => {
    const result = await run('volc_mediakit_capabilities', {})
    expect(result.configured).toBe(true)
    expect(result.versions.generative).toContain('1080p')
    expect(result.endpoints.enhanceVideo).toContain('/tools/enhance-video')
  })

  it('uploads local video and returns a mediakit reference', async () => {
    const video = join(home, 'source.mp4')
    await writeFile(video, Buffer.from('video-bytes'))
    const result = await run('volc_mediakit_upload', { video })
    expect(result.videoUrl).toBe('mediakit://file-123')
    expect(result.bytes).toBe(11)
    expect(requests.some(request => request.method === 'PUT' && request.path === '/upload/file-123')).toBe(true)
    expect(requests.every(request => request.authorization === 'Bearer test-key' || request.path === '/upload/file-123')).toBe(true)
  })

  it('submits a professional enhancement and polls to completion', async () => {
    const video = join(home, 'source.mp4')
    await writeFile(video, Buffer.from('video-bytes'))
    const result = await run('volc_video_enhance', {
      video,
      toolVersion: 'professional',
      scene: 'short_series',
      resolution: '1080p',
      bitDepth: 10,
      codec: 'h265',
      waitMs: 5000,
    })
    expect(result).toMatchObject({ taskId: 'enhance-1', status: 'completed', outputUrl: 'https://cdn.example/enhanced.mp4' })
    const submit = requests.find(request => request.path === '/v1/tools/enhance-video')
    const payload = JSON.parse(submit!.body.toString())
    expect(payload).toMatchObject({ video_url: 'mediakit://file-123', tool_version: 'professional', scene: 'short_series', resolution: '1080p', bit_depth: 10, codec: 'h265' })
  })

  it('submits generative enhancement for a remote URL', async () => {
    const result = await run('volc_video_enhance_generative', {
      video: 'https://cdn.example/source.mp4',
      resolution: '1080p',
    })
    expect(result).toMatchObject({ taskId: 'gen-1', status: 'submitted', uploaded: false })
    const submit = requests.find(request => request.path === '/v1/tools/enhance-video-generative')
    expect(JSON.parse(submit!.body.toString())).toMatchObject({ video_url: 'https://cdn.example/source.mp4', resolution: '1080p' })
  })

  it('queries an enhancement task', async () => {
    const result = await run('volc_mediakit_task', { taskId: 'enhance-1' })
    expect(result).toMatchObject({ taskId: 'enhance-1', status: 'completed', videoUrl: 'https://cdn.example/enhanced.mp4' })
  })

  it('queries and calls the full MediaKit catalog', async () => {
    const capabilities = await run('volc_mediakit_capabilities', {})
    expect(capabilities.catalog.total).toBe(98)
    const catalog = await run('volc_mediakit_catalog', { query: '语义切片' })
    expect(catalog.total).toBe(98)
    expect(catalog.categories).toEqual(expect.arrayContaining([{ id: 'understanding', label: '理解、识别与质检', count: 10 }]))
    expect(catalog.endpoints.map((entry: any) => entry.slug)).toEqual(expect.arrayContaining(['semantic-segment', 'semantic-segment-pro']))
    const semantic = catalog.endpoints.find((entry: any) => entry.slug === 'semantic-segment')
    expect(semantic.summary).toContain('语义')
    expect(semantic.categoryLabel).toBe('理解、识别与质检')
    expect(semantic.callWith).toBe('volc_semantic_segment')
    const subtitle = await run('volc_mediakit_catalog', { query: '字幕擦除', category: 'cleanup' })
    expect(subtitle.endpoints.map((entry: any) => entry.slug)).toContain('erase-video-subtitle-pro')
    expect(subtitle.endpoints.find((entry: any) => entry.slug === 'erase-video-subtitle-pro').namedTool).toBe('volc_erase_subtitle_pro')
    const generic = await run('volc_mediakit_catalog', { query: '图像压缩' })
    expect(generic.endpoints.find((entry: any) => entry.slug === 'compress-image')).toMatchObject({
      category: 'image',
      mediaArg: 'image',
      namedTool: null,
      callWith: 'volc_mediakit_call',
    })
    const result = await run('volc_mediakit_call', {
      endpoint: 'segment-scenes',
      video: 'https://cdn.example/source.mp4',
      waitMs: 0,
    })
    expect(result).toMatchObject({ endpoint: 'segment-scenes', taskId: 'enhance-1', status: 'submitted' })
  })

  it('discovers the platform compute square and NewAPI sources', async () => {
    const sources = await run('compute_sources', {})
    expect(sources.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'plaza', configured: true, modelCount: 6 }),
      expect.objectContaining({ id: 'newapi', configured: true, modelCount: 6 }),
    ]))
    expect(JSON.stringify(sources)).not.toContain('ek_test')
    const plaza = await run('compute_models', { source: 'plaza', query: 'flux' })
    expect(plaza.models[0]).toMatchObject({ id: 'flux-test', kind: 'image', endpoints: ['/images/generations'], billingUnit: 'image', discountRate: 0.8 })
    const newapi = await run('compute_models', { source: 'newapi', query: 'whisper' })
    expect(newapi.models[0]).toMatchObject({ id: 'whisper-test', kind: 'asr' })
  })

  it('follows same-origin compute redirects without dropping plaza credentials', async () => {
    redirects.set('/plaza/v1/models', '/plaza/v1/models?redirected=1')
    const models = await run('compute_models', { source: 'plaza' })
    expect(models.total).toBe(6)
    expect(requests.filter(request => request.path === '/plaza/v1/models')).toHaveLength(2)
    expect(requests.filter(request => request.path === '/plaza/v1/models').every(request => request.apiKey === 'ek_test')).toBe(true)
  })

  it('refuses cross-origin compute redirects before sending plaza credentials', async () => {
    redirects.set('/plaza/v1/models', 'http://127.0.0.1:1/steal')
    await expect(run('compute_models', { source: 'plaza' })).rejects.toThrow('已阻止凭据外发')
    expect(requests.filter(request => request.path === '/plaza/v1/models')).toHaveLength(1)
  })

  it('calls text and media through both compute sources', async () => {
    const plaza = await run('compute_chat', { source: 'plaza', prompt: '你好' })
    expect(plaza).toMatchObject({ source: 'plaza', model: 'gpt-test', text: '算力广场回答' })
    const newapi = await run('compute_chat', { source: 'newapi', prompt: '你好' })
    expect(newapi).toMatchObject({ source: 'newapi', model: 'gpt-test', text: 'NewAPI 回答' })
    const image = await run('compute_image_generate', { source: 'plaza', prompt: '一只猫' })
    expect(image).toMatchObject({ source: 'plaza', model: 'flux-test', images: [{ url: 'https://cdn.example/plaza.png' }] })
    const embed = await run('compute_embeddings', { source: 'newapi', text: '向量' })
    expect(embed.vectors).toEqual([[0.5, 0.6]])
    const speech = await run('compute_audio_speech', { source: 'newapi', input: '你好' })
    expect((await readFile(speech.path)).toString()).toBe('newapi-mp3')
    const audio = join(home, 'voice.mp3')
    await writeFile(audio, Buffer.from('audio'))
    const asr = await run('compute_transcribe', { source: 'newapi', path: audio })
    expect(asr.response).toEqual({ text: 'NewAPI 识别结果' })
    expect(requests.filter(request => request.path.startsWith('/plaza/v1/')).every(request => request.authorization === 'Bearer ek_test')).toBe(true)
  })

  it('reuses the awbotdsh-link platform grant for the compute square', async () => {
    await mkdir(join(home, 'awbotdsh-link'), { recursive: true })
    await writeFile(join(home, 'awbotdsh-link', 'link.json'), JSON.stringify({ baseUrl: baseUrl.replace(/\/v1$/, '').replace(/\/v1$/, '') + '/plaza' }))
    await writeFile(join(home, 'awbotdsh-link', 'model.json'), JSON.stringify({
      baseUrl: 'http://127.0.0.1:1690/v1',
      apiKey: 'lk_from_grant',
      channelId: -1,
      model: 'gpt-test',
      source: 'platform',
    }))
    const savedBase = process.env.PLATFORM_API_BASE
    delete process.env.PLATFORM_API_BASE
    try {
      const sources = await run('compute_sources', {})
      expect(sources.sources[0]).toMatchObject({
        id: 'plaza',
        configured: true,
        baseUrl: `${baseUrl.replace(/\/v1$/, '')}/plaza/v1`,
        grantedModel: 'gpt-test',
        channelId: -1,
      })
      expect(JSON.stringify(sources)).not.toContain('lk_from_grant')
      const chat = await run('compute_chat', { source: 'plaza', prompt: '你好' })
      expect(chat.text).toBe('算力广场回答')
      const request = requests.find(item => item.path === '/plaza/v1/chat/completions')
      expect(request?.authorization).toBe('Bearer lk_from_grant')
    } finally {
      process.env.PLATFORM_API_BASE = savedBase
    }
  })

  it('submits and polls compute video tasks and reaches extra endpoints', async () => {
    const video = await run('compute_video_generate', { source: 'newapi', prompt: '海边日落', waitMs: 5000 })
    expect(video).toMatchObject({ source: 'newapi', model: 'sora-test', taskId: 'newapi-video-1', status: 'completed', videoUrl: 'https://cdn.example/newapi.mp4' })
    const rerank = await run('compute_request', { source: 'newapi', path: '/rerank', body: { query: 'a', documents: ['b'] } })
    expect(rerank.response).toEqual({ results: [{ index: 0, relevance_score: 0.9 }] })
  })

  it('self heals transient read requests across compute, MediaKit and Ark', async () => {
    failures.set('/plaza/v1/models', { status: 503, remaining: 1 })
    failures.set('/v1/tasks/enhance-1', { status: 503, remaining: 1 })
    failures.set('/ark/v3/contents/generations/tasks/cgt-1', { status: 503, remaining: 1 })
    const models = await run('compute_models', { source: 'plaza' })
    expect(models.total).toBe(6)
    const media = await run('volc_mediakit_task', { taskId: 'enhance-1' })
    expect(media).toMatchObject({ status: 'completed', videoUrl: 'https://cdn.example/enhanced.mp4' })
    const ark = await run('volc_ark_video_task', { taskId: 'cgt-1' })
    expect(ark).toMatchObject({ status: 'succeeded', videoUrl: 'https://cdn.example/seedance.mp4' })
    for (const path of ['/plaza/v1/models', '/v1/tasks/enhance-1', '/ark/v3/contents/generations/tasks/cgt-1']) {
      expect(requests.filter(request => request.path === path)).toHaveLength(2)
    }
  })

  it('does not retry billing failures or repeat compute generation', async () => {
    failures.set('/plaza/v1/models', { status: 401, remaining: 2 })
    await expect(run('compute_models', { source: 'plaza' })).rejects.toThrow('HTTP 401')
    expect(requests.filter(request => request.path === '/plaza/v1/models')).toHaveLength(1)
    failures.set('/newapi/v1/chat/completions', { status: 402, remaining: 2 })
    await expect(run('compute_chat', { source: 'newapi', model: 'gpt-test', prompt: '你好' }))
      .rejects.toThrow('HTTP 402')
    expect(requests.filter(request => request.path === '/newapi/v1/chat/completions')).toHaveLength(1)
    failures.set('/newapi/v1/videos', { status: 503, remaining: 2 })
    await expect(run('compute_video_generate', { source: 'newapi', model: 'sora-test', prompt: '海边日落' }))
      .rejects.toThrow('HTTP 503')
    expect(requests.filter(request => request.path === '/newapi/v1/videos')).toHaveLength(1)
  })

  it('uses ARK_API_KEY for Seedance and Seedream directly', async () => {
    const ark = await run('volc_ark_capabilities', {})
    expect(ark.configured).toBe(true)
    expect(ark.models.seedance).toBe('doubao-seedance-2-5-260628')
    const generated = await run('volc_seedance_generate', {
      prompt: '海边日落',
      imageUrl: 'https://cdn.example/frame.png',
      imageRole: 'first_frame',
      generateAudio: true,
      watermark: false,
      returnLastFrame: true,
      waitMs: 5000,
    })
    expect(generated).toMatchObject({ taskId: 'cgt-1', status: 'succeeded', videoUrl: 'https://cdn.example/seedance.mp4' })
    const seedanceRequest = requests.find(request => request.path === '/ark/v3/contents/generations/tasks')
    const payload = JSON.parse(seedanceRequest!.body.toString())
    expect(payload.model).toBe('doubao-seedance-2-5-260628')
    expect(payload.generate_audio).toBe(true)
    expect(payload.return_last_frame).toBe(true)
    expect(payload.content).toEqual([
      { type: 'text', text: '海边日落' },
      { type: 'image_url', image_url: { url: 'https://cdn.example/frame.png' }, role: 'first_frame' },
    ])

    const seedream = await run('volc_seedream_generate', { prompt: '赛博朋克海报', size: '1024x1024' })
    expect(seedream).toMatchObject({ images: [{ url: 'https://cdn.example/seedream.png' }] })
    const query = await run('volc_ark_video_task', { taskId: 'cgt-1' })
    expect(query).toMatchObject({ taskId: 'cgt-1', status: 'succeeded', videoUrl: 'https://cdn.example/seedance.mp4' })
  })
})

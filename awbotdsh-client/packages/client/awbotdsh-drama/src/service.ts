import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { Job } from './types.js'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { DramaSettings, MediaStatus, ProjectState } from './types.js'
import { JobManager, type JobControls } from './jobs.js'
import { createLlmRunner, type LlmRunner } from './llm.js'
import { probeMediaGateway, probeMediaGateways } from './media/backend.js'
import { saveTosCredentials, testTos, tosStatus as tosStatusOf, uploadTosFile } from './media/tos.js'
import {
  DramaBackendManager,
  backendApiKey,
} from './backend/manager.js'
import { DramaMcpBridge } from './backend/mcp.js'
import {
  generatePrompts,
  generateScript,
  generateStory,
  ingestSource,
  optimizeStory,
  planCharacters,
  planEpisodes,
  planProps,
  planScenes,
  saveStory,
  type PipelineContext,
} from './pipeline/content.js'
import {
  composeEpisodes,
  enhanceEpisodes,
  generateAudio,
  generateFrames,
  generatePortraits,
  generateSceneImages,
  generateVideos,
} from './pipeline/media.js'
import { loadSettings, normalizeSettings, pluginRoot, saveSettings } from './settings.js'
import {
  createProject,
  exportProject,
  listProjects,
  loadCanvas,
  loadProject,
  projectDir,
  projectSummary,
  readSource,
  removeProject,
  saveCanvas,
  saveProject,
  writeSource,
} from './store.js'

const MAX_SOURCE_BYTES = 8 * 1024 * 1024

export interface DramaState {
  settings: DramaSettings
  workspaceDir: string
  media: MediaStatus
  tos: unknown
  backend: unknown
  defaultSelection: { provider: string; model: string } | null
  projects: Array<Record<string, unknown>>
  jobs: Job[]
}

export class DramaService {
  private settings: DramaSettings
  private readonly llm: LlmRunner
  private readonly backend: DramaBackendManager
  private readonly backendTools: DramaMcpBridge

  private constructor(
    private readonly ctx: Context,
    private readonly jobs: JobManager,
    settings: DramaSettings,
  ) {
    this.settings = settings
    this.llm = createLlmRunner(ctx, () => this.settings)
    this.backend = new DramaBackendManager(ctx, () => this.settings)
    this.backendTools = new DramaMcpBridge(ctx, () => this.settings)
  }

  static async create(ctx: Context): Promise<DramaService> {
    const settings = await loadSettings()
    const jobs = new JobManager(join(pluginRoot(), 'jobs.json'), ctx.logger)
    await jobs.init()
    return new DramaService(ctx, jobs, settings)
  }

  async refreshBackendTools(): Promise<Record<string, unknown>> {
    return this.backendTools.registerTools()
  }

  async backendInfo(): Promise<Record<string, unknown>> {
    return { ...await this.backend.status(), agentTools: this.backendTools.status() }
  }

  getSettings(): DramaSettings {
    return { ...this.settings, textSelection: this.settings.textSelection ? { ...this.settings.textSelection } : null }
  }

  async updateSettings(patch: Partial<DramaSettings>): Promise<DramaSettings> {
    this.settings = await saveSettings(normalizeSettings({ ...this.settings, ...patch }, this.settings))
    return this.getSettings()
  }

  private get workspaceDir(): string {
    return this.settings.workspaceDir
  }

  private defaultSelection(): { provider: string; model: string } | null {
    try {
      const selection = this.ctx.agentDefaultModel?.currentSelection?.()
      return selection?.provider && selection.model ? { provider: selection.provider, model: selection.model } : null
    } catch {
      return null
    }
  }

  async modelCatalog(): Promise<Record<string, unknown>> {
    const providers: Array<Record<string, unknown>> = []
    try {
      const rows = await this.ctx.llm.listProviders()
      for (const provider of rows as Array<{ id: string; name?: string }>) {
        let models: Array<{ id: string; name: string }> = []
        try {
          const listed = await this.ctx.llm.listModels(provider.id)
          models = (listed as Array<{ id: string; name?: string }>).map(item => ({ id: item.id, name: item.name || item.id }))
        } catch {
          models = []
        }
        providers.push({ id: provider.id, name: provider.name || provider.id, models })
      }
    } catch {
      // 模型目录读取失败时仍可跟随默认模型
    }
    return { providers, defaultSelection: this.defaultSelection(), selected: this.settings.textSelection }
  }

  async state(): Promise<DramaState> {
    const projects = (await listProjects(this.workspaceDir)).map(projectSummary)
    return {
      settings: this.getSettings(),
      workspaceDir: this.workspaceDir,
      media: await probeMediaGateway(this.ctx),
      tos: await tosStatusOf(this.ctx, this.settings),
      backend: await this.backendInfo(),
      defaultSelection: this.defaultSelection(),
      projects,
      jobs: this.jobs.list(),
    }
  }

  async check(): Promise<Record<string, unknown>> {
    const gateways = await probeMediaGateways(this.ctx)
    const media = gateways.primary
    let text: Record<string, unknown>
    try {
      const selection = this.llm.selection()
      text = { ok: true, provider: selection.provider, model: selection.model }
    } catch (error) {
      text = { ok: false, detail: error instanceof Error ? error.message : String(error) }
    }
    const projects = await listProjects(this.workspaceDir).catch(() => [])
    return {
      text,
      media,
      gateways: gateways.gateways,
      tos: await tosStatusOf(this.ctx, this.settings),
      workspaceDir: this.workspaceDir,      projectCount: projects.length,
      ffmpeg: '合成使用本机 ffmpeg；没有时只写 compose.json 并保留逐段视频',
    }
  }

  async projects(): Promise<Array<Record<string, unknown>>> {
    return (await listProjects(this.workspaceDir)).map(projectSummary)
  }

  async projectDetail(id: string): Promise<Record<string, unknown>> {
    const project = await loadProject(this.workspaceDir, id)
    return {
      project: projectSummary(project),
      detail: project,
      canvas: await loadCanvas(this.workspaceDir, project.id),
      jobs: this.jobs.list(project.id),
      media: await probeMediaGateway(this.ctx),
      backend: {
        status: await this.backendInfo(),
        backendProjectId: project.backendProjectId || null,
        toolsUrl: await this.backend.toolsUrl(project),
      },
    }
  }

  async create(input: Record<string, unknown>): Promise<ProjectState> {
    const source = String(input.source || '')
    const rawId = typeof input.projectId === 'string' ? input.projectId : typeof input.id === 'string' ? input.id : undefined
    const project = await createProject(this.workspaceDir, {
      ...(rawId ? { id: rawId } : {}),
      ...(typeof input.title === 'string' ? { title: input.title } : {}),
      source,
      aspectRatio: typeof input.aspectRatio === 'string' && input.aspectRatio ? String(input.aspectRatio) : this.settings.aspectRatio,
      targetEpisodes: Number(input.targetEpisodes) || this.settings.targetEpisodes,
      targetBeats: Number(input.targetBeats) || this.settings.targetBeats,
    })
    return project
  }

  async importFromPath(input: Record<string, unknown>): Promise<ProjectState> {
    const raw = String(input.path || '').trim()
    if (!raw) throw new Error('请提供小说文件绝对路径')
    const path = isAbsolute(raw) ? raw : resolve(raw)
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) throw new Error(`文件不存在：${path}`)
    if (info.size > MAX_SOURCE_BYTES) throw new Error(`文件超过 ${Math.round(MAX_SOURCE_BYTES / 1024 / 1024)}MB，请先拆分`)
    const source = await readFile(path, 'utf8')
    const title = typeof input.title === 'string' && input.title.trim() ? input.title : path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || '未命名项目'
    return this.create({ ...input, title, source })
  }

  async deleteProject(id: string, confirm: boolean): Promise<Record<string, unknown>> {
    if (!confirm) throw new Error('删除项目需要显式传 confirm=true')
    await this.jobs.cancelProject(id)
    await removeProject(this.workspaceDir, id)
    return { ok: true, id }
  }

  async sourceOf(id: string): Promise<Record<string, unknown>> {
    const project = await loadProject(this.workspaceDir, id)
    return { project: projectSummary(project), source: await readSource(this.workspaceDir, project), chapters: project.chapters }
  }

  async saveSourceOf(id: string, text: string): Promise<Record<string, unknown>> {
    const project = await loadProject(this.workspaceDir, id)
    await writeSource(this.workspaceDir, project, text)
    project.stages.ingest = 'pending'
    project.bible = null
    project.episodes = []
    project.stages.episodes = 'pending'
    project.stages.prompts = 'pending'
    await saveProject(this.workspaceDir, project)
    return { project: projectSummary(project), chapters: project.chapters }
  }

  async canvasOf(id: string): Promise<Record<string, unknown>> {
    await loadProject(this.workspaceDir, id)
    return { projectId: id, positions: await loadCanvas(this.workspaceDir, id) }
  }

  async saveCanvasOf(id: string, positions: unknown): Promise<Record<string, unknown>> {
    await loadProject(this.workspaceDir, id)
    return { projectId: id, positions: await saveCanvas(this.workspaceDir, id, positions) }
  }

  async mediaFilePath(id: string, rel: string): Promise<string> {
    await loadProject(this.workspaceDir, id)
    const root = await realpath(projectDir(this.workspaceDir, id))
    const abs = await realpath(resolve(root, rel)).catch(() => '')
    if (!abs || (abs !== root && !abs.startsWith(root + sep))) throw new Error('媒体路径越界或文件不存在')
    const info = await stat(abs).catch(() => null)
    if (!info?.isFile()) throw new Error('媒体文件不存在')
    return abs
  }

  async mediaModels(): Promise<Record<string, unknown>> {
    const text = this.defaultSelection()
    try {
      const api = this.ctx.aipddMedia.api
      const models = await api.listModels(this.ctx, AbortSignal.timeout(20_000))
      const groups: Record<string, Array<Record<string, unknown>>> = {}
      for (const model of models) {
        const kind = model.kind || 'other'
        groups[kind] = [...(groups[kind] || []), { id: model.id, endpoints: model.endpoints }]
      }
      return { text, media: { baseUrl: api.aipddBaseUrl(), keyRef: api.AIPDD_KEY_REF, groups }, selected: this.getSettings() }
    } catch (error) {
      return {
        text,
        media: { baseUrl: '', keyRef: 'AIPDD_API_KEY', groups: {} },
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  async tosStatus(): Promise<Record<string, unknown>> {
    return { ...await tosStatusOf(this.ctx, this.settings) }
  }

  async saveTos(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const patch: Partial<DramaSettings> = {}
    if (typeof input.tosEnabled === 'boolean') patch.tosEnabled = input.tosEnabled
    if (typeof input.tosRegion === 'string') patch.tosRegion = input.tosRegion
    if (typeof input.tosBucket === 'string') patch.tosBucket = input.tosBucket
    if (typeof input.tosEndpoint === 'string') patch.tosEndpoint = input.tosEndpoint
    if (typeof input.tosPrefix === 'string') patch.tosPrefix = input.tosPrefix
    if (typeof input.tosPublicBaseUrl === 'string') patch.tosPublicBaseUrl = input.tosPublicBaseUrl
    if (typeof input.tosUseForVideoFrame === 'boolean') patch.tosUseForVideoFrame = input.tosUseForVideoFrame
    if (Object.keys(patch).length > 0) await this.updateSettings(patch)
    await saveTosCredentials(this.ctx, {
      accessKeyId: input.accessKeyId,
      secretAccessKey: input.secretAccessKey,
      sessionToken: input.sessionToken,
      clearSecrets: input.clearSecrets,
    })
    return { settings: this.getSettings(), tos: await tosStatusOf(this.ctx, this.settings) }
  }

  async tosTest(): Promise<Record<string, unknown>> {
    return testTos(this.ctx, this.settings)
  }

  async tosUpload(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const projectId = String(input.projectId || '')
    const relative = String(input.relative || '')
    const absolutePath = String(input.path || '')
    if (!projectId) throw new Error('请提供 projectId')
    const filePath = relative ? await this.mediaFilePath(projectId, relative) : absolutePath
    if (!filePath) throw new Error('请提供 relative（项目内相对路径）或 path（本机绝对路径）')
    return {
      ...await uploadTosFile(this.ctx, this.settings, {
        filePath,
        projectId,
        relative: relative || filePath.split(/[\\/]/).pop() || 'artifact',
        ...(typeof input.key === 'string' && input.key.trim() ? { key: input.key.trim() } : {}),
      }),
    }
  }

  async backendStatus(): Promise<Record<string, unknown>> {
    return this.backendInfo()
  }

  async saveBackendConfig(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const patch: Partial<DramaSettings> = {}
    if (typeof input.backendEnabled === 'boolean') patch.backendEnabled = input.backendEnabled
    if (typeof input.backendRepo === 'string') patch.backendRepo = input.backendRepo
    if (typeof input.backendUrl === 'string') patch.backendUrl = input.backendUrl
    if (typeof input.backendAutoStart === 'boolean') patch.backendAutoStart = input.backendAutoStart
    if (typeof input.backendProjectPrefix === 'string') patch.backendProjectPrefix = input.backendProjectPrefix
    if (typeof input.backendFrontendDist === 'string') patch.backendFrontendDist = input.backendFrontendDist
    if (Object.keys(patch).length > 0) await this.updateSettings(patch)
    if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
      await this.ctx.credentials.set(credentialRef('AIPDD_DRAMA_API_KEY'), input.apiKey.trim())
    } else if (input.clearApiKey === true) {
      await this.ctx.credentials.unset(credentialRef('AIPDD_DRAMA_API_KEY'))
    }
    if (this.settings.backendEnabled) {
      await this.refreshBackendTools().catch(() => undefined)
    }
    return { settings: this.getSettings(), backend: await this.backendInfo() }
  }

  async startBackend(): Promise<Record<string, unknown>> {
    return this.backend.start()
  }

  async stopBackend(): Promise<Record<string, unknown>> {
    return this.backend.stop()
  }

  async backendProjects(): Promise<Record<string, unknown>> {
    return { projects: await this.backend.listProjects(), hasApiKey: Boolean(await backendApiKey(this.ctx)) }
  }

  async mapBackendProject(id: string, backendProjectId?: string): Promise<Record<string, unknown>> {
    const project = await loadProject(this.workspaceDir, id)
    if (backendProjectId) {
      const rows = await this.backend.listProjects()
      const hit = rows.find(row => String(row.id || '') === backendProjectId || String(row.name || '') === backendProjectId)
      if (!hit) throw new Error(`当前系统里找不到项目 ${backendProjectId}`)
      project.backendProjectId = String(hit.id || hit.name || backendProjectId)
      await saveProject(this.workspaceDir, project)
      const config = await this.backendInfo()
      return {
        project: projectSummary(project),
        backendProjectId: project.backendProjectId,
        toolsUrl: `${String(config.url || this.settings.backendUrl).replace(/\/+$/, '')}/projects/${encodeURIComponent(project.backendProjectId)}/tools`,
        created: false,
      }
    }
    const result = await this.backend.ensureProject(project)
    project.backendProjectId = String(result.backendProjectId || '')
    await saveProject(this.workspaceDir, project)
    return { ...result, project: projectSummary(project) }
  }

  async assetsOf(id: string): Promise<Record<string, unknown>> {
    const project = await loadProject(this.workspaceDir, id)
    const root = projectDir(this.workspaceDir, id)
    const item = (file: string | undefined): Record<string, unknown> => file ? { relative: file, path: join(root, file) } : {}
    const withFile = (base: Record<string, unknown>, file: string | undefined): Record<string, unknown> => ({ ...base, ...item(file) })
    const frames: Array<Record<string, unknown>> = []
    const videos: Array<Record<string, unknown>> = []
    const audios: Array<Record<string, unknown>> = []
    for (const episode of project.episodes) {
      for (const beat of episode.beats) {
        if (beat.frameFile) frames.push({ episode: episode.index, beat: beat.index, ...item(beat.frameFile) })
        if (beat.videoFile) videos.push({ episode: episode.index, beat: beat.index, ...item(beat.videoFile) })
        if (beat.audioFile) audios.push({ episode: episode.index, beat: beat.index, ...item(beat.audioFile) })
      }
    }
    return {
      project: projectSummary(project),
      root,
      text: {
        source: item(project.sourceFile),
        stories: project.episodes.map(episode => withFile({ episode: episode.index }, episode.storyFile)).filter(row => row.relative),
        scripts: project.episodes.map(episode => ({ episode: episode.index, script: item(episode.scriptFile), markdown: item(episode.scriptMdFile) })),
        subtitles: project.episodes.map(episode => withFile({ episode: episode.index }, episode.srtFile)).filter(row => row.relative),
      },
      media: {
        portraits: project.characters.map(character => withFile({ name: character.name }, character.portraitFile)).filter(row => row.relative),
        scenes: project.scenes.map(scene => withFile({ name: scene.name }, scene.imageFile)).filter(row => row.relative),
        frames,
        videos,
        audios,
        finals: project.episodes.map(episode => withFile({ episode: episode.index }, episode.finalFile)).filter(row => row.relative),
        enhanced: project.episodes.map(episode => withFile({ episode: episode.index }, episode.enhancedFile)).filter(row => row.relative),
        compose: project.episodes.map(episode => withFile({ episode: episode.index }, episode.composeFile)).filter(row => row.relative),
      },
    }
  }

  async startRun(id: string, options: { through?: 'text' | 'media' | 'final'; force?: boolean; targetEpisodes?: number; targetBeats?: number } = {}): Promise<Job> {
    const through = options.through || 'text'
    return this.jobs.start(id, '一键生产', (_job, controls) => this.withProject(id, controls, async (pipe) => {
      const project = pipe.project
      if (!project.bible) await ingestSource(pipe)
      if (project.episodes.length === 0 || options.force) {
        await planEpisodes(pipe, options.targetEpisodes || project.style.targetEpisodes)
      }
      for (const episode of project.episodes) {
        if (!episode.story || options.force) await generateStory(pipe, episode.index)
      }
      for (const episode of project.episodes) {
        if (episode.beats.length === 0 || options.force) {
          await generateScript(pipe, episode.index, options.targetBeats || project.style.targetBeats)
        }
      }
      if (project.characters.length === 0 || options.force) await planCharacters(pipe)
      if (project.scenes.length === 0 || options.force) await planScenes(pipe)
      if (project.props.length === 0) await planProps(pipe)
      if (project.stages.prompts !== 'done' || options.force) await generatePrompts(pipe)
      if (through === 'text') return { through, project: projectSummary(project) }

      const media = await probeMediaGateway(this.ctx)
      if (!media.available) throw new Error(`文本主链已完成；媒体阶段未执行：${media.detail}`)
      const mediaOptions = options.force ? { force: true } : {}
      await generatePortraits(pipe, mediaOptions)
      await generateSceneImages(pipe, mediaOptions)
      await generateFrames(pipe, mediaOptions)
      await generateVideos(pipe, mediaOptions)
      await generateAudio(pipe, mediaOptions)
      if (through === 'final') await composeEpisodes(pipe, mediaOptions)
      return { through, project: projectSummary(project) }
    }))
  }

  async startIngest(id: string): Promise<Job> {
    return this.jobs.start(id, '小说解析', (_job, controls) => this.withProject(id, controls, pipe => ingestSource(pipe)))
  }

  async startEpisodes(id: string, count?: number): Promise<Job> {
    return this.jobs.start(id, '分集规划', (_job, controls) => this.withProject(id, controls, pipe =>
      planEpisodes(pipe, Number(count) || pipe.project.style.targetEpisodes)))
  }

  async startStory(id: string, episode?: number, notes?: string): Promise<Job> {
    return this.jobs.start(id, notes ? '故事优化' : '故事生成', async (_job, controls) => {
      const project = await loadProject(this.workspaceDir, id)
      const targets = episode ? [episode] : project.episodes.map(item => item.index)
      if (targets.length === 0) throw new Error('还没有分集，请先规划分集')
      const results: Record<string, unknown>[] = []
      controls.progress(0, targets.length, '生成故事')
      for (let index = 0; index < targets.length; index += 1) {
        const target = targets[index]!
        const fresh = await loadProject(this.workspaceDir, id)
        const pipe = this.pipe(fresh, controls)
        const episodeState = notes
          ? await optimizeStory(pipe, target, String(notes))
          : await generateStory(pipe, target)
        results.push({ episode: target, title: episodeState.title, storyChars: episodeState.story.length })
        controls.progress(index + 1, targets.length, `第 ${target} 集故事完成`)
      }
      return { episodes: results }
    })
  }

  async saveStoryText(id: string, episode: number, story: string): Promise<Record<string, unknown>> {
    const project = await loadProject(this.workspaceDir, id)
    const pipe = this.pipe(project, null)
    const saved = await saveStory(pipe, episode, story)
    return { episode: saved.index, storyChars: saved.story.length, project: projectSummary(project) }
  }

  async startScript(id: string, episode?: number, beats?: number): Promise<Job> {
    return this.jobs.start(id, '剧本生成', async (_job, controls) => {
      const project = await loadProject(this.workspaceDir, id)
      const targets = episode ? [episode] : project.episodes.map(item => item.index)
      if (targets.length === 0) throw new Error('还没有分集，请先规划分集')
      const results: Record<string, unknown>[] = []
      controls.progress(0, targets.length, '生成剧本')
      for (let index = 0; index < targets.length; index += 1) {
        const target = targets[index]!
        const fresh = await loadProject(this.workspaceDir, id)
        const pipe = this.pipe(fresh, controls)
        const episodeState = await generateScript(pipe, target, Number(beats) || fresh.style.targetBeats)
        results.push({ episode: target, title: episodeState.title, beats: episodeState.beats.length })
        controls.progress(index + 1, targets.length, `第 ${target} 集剧本完成`)
      }
      return { episodes: results }
    })
  }

  async startPlan(id: string, kind: 'characters' | 'scenes' | 'props'): Promise<Job> {
    return this.jobs.start(id, kind === 'characters' ? '人物规划' : kind === 'scenes' ? '场景规划' : '道具规划', (_job, controls) =>
      this.withProject(id, controls, async (pipe) => {
        if (kind === 'characters') return { characters: (await planCharacters(pipe)).length }
        if (kind === 'scenes') return { scenes: (await planScenes(pipe)).length }
        return { props: (await planProps(pipe)).length }
      }))
  }

  async startPrompts(id: string): Promise<Job> {
    return this.jobs.start(id, '分镜提示词', (_job, controls) => this.withProject(id, controls, pipe => generatePrompts(pipe)))
  }

  async startMedia(id: string, kind: string, options: { episode?: number; force?: boolean; resolution?: string; engine?: string } = {}): Promise<Job> {
    const labels: Record<string, string> = {
      portraits: '人物定妆照',
      scenes: '场景图',
      frames: '首帧',
      videos: '视频片段',
      audio: '配音',
      compose: '合成成片',
      enhance: '成片增强',
    }
    if (!labels[kind]) throw new Error('kind 只能是 portraits / scenes / frames / videos / audio / compose / enhance')
    const episodes = options.episode ? [options.episode] : undefined
    return this.jobs.start(id, labels[kind]!, (_job, controls) => this.withProject(id, controls, async (pipe) => {
      const mediaOptions = { ...(episodes ? { episodes } : {}), ...(options.force ? { force: true } : {}) }
      if (kind === 'portraits') return generatePortraits(pipe, mediaOptions)
      if (kind === 'scenes') return generateSceneImages(pipe, mediaOptions)
      if (kind === 'frames') return generateFrames(pipe, mediaOptions)
      if (kind === 'videos') return generateVideos(pipe, mediaOptions)
      if (kind === 'audio') return generateAudio(pipe, mediaOptions)
      if (kind === 'enhance') return enhanceEpisodes(pipe, {
        ...mediaOptions,
        ...(options.resolution ? { resolution: options.resolution } : {}),
        ...(options.engine ? { engine: options.engine as 'auto' | 'volc' | 'local' } : {}),
      })
      return composeEpisodes(pipe, mediaOptions)
    }))
  }

  async exportProject(id: string): Promise<Record<string, unknown>> {
    const project = await loadProject(this.workspaceDir, id)
    const result = await exportProject(this.workspaceDir, project)
    project.stages.export = 'done'
    await saveProject(this.workspaceDir, project)
    return result
  }

  status(projectId?: string, jobId?: string): Record<string, unknown> {
    if (jobId) {
      const job = this.jobs.get(jobId)
      if (!job) throw new Error(`任务 ${jobId} 不存在`)
      return { job }
    }
    return { jobs: this.jobs.list(projectId) }
  }

  cancelJob(jobId: string): Record<string, unknown> {
    const job = this.jobs.cancel(jobId)
    if (!job) throw new Error(`任务 ${jobId} 不存在`)
    return { job }
  }

  async dispose(): Promise<void> {
    await this.jobs.dispose()
    await this.backendTools.dispose()
    await this.backend.dispose()
  }

  private pipe(project: ProjectState, controls: JobControls | null): PipelineContext {
    const signal = controls?.signal ?? new AbortController().signal
    return {
      workspaceDir: this.workspaceDir,
      project,
      llm: this.llm,
      settings: this.getSettings(),
      ctx: this.ctx,
      signal,
      save: () => saveProject(this.workspaceDir, project),
      progress: (done, total, label) => controls?.progress(done, total, label),
      log: line => controls?.log(line),
    }
  }

  private async withProject<T>(id: string, controls: JobControls, work: (pipe: PipelineContext) => Promise<T>): Promise<T> {
    const project = await loadProject(this.workspaceDir, id)
    return work(this.pipe(project, controls))
  }
}

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Job } from './types.js'

export interface JobControls {
  signal: AbortSignal
  progress(done: number, total: number, label: string): void
  log(line: string): void
}

type JobWork = (job: Job, controls: JobControls) => Promise<unknown>

const MAX_JOBS = 80

export class JobManager {
  private readonly jobs = new Map<string, Job>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly activeRuns = new Map<string, Promise<void>>()
  private disposed = false
  private lastPersist = 0
  private persistChain: Promise<void> = Promise.resolve()

  constructor(private readonly file: string, private readonly logger?: { warn?: (message: string) => void }) {}

  async init(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as unknown
      const rows: unknown[] = Array.isArray(raw) ? raw : []
      for (const entry of rows) {
        if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
        const job = entry as Job
        if (typeof job.id !== 'string') continue
        if (job.status === 'running') {
          job.status = 'failed'
          job.error = '进程重启，任务已中断；请重新发起'
          job.updatedAt = new Date().toISOString()
        }
        this.jobs.set(job.id, job)
      }
    } catch {
      // 首次启动没有任务文件
    }
  }

  list(projectId?: string): Job[] {
    const rows = [...this.jobs.values()]
    return rows
      .filter(job => !projectId || job.projectId === projectId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, MAX_JOBS)
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id)
  }

  active(projectId: string): Job | undefined {
    return [...this.jobs.values()].find(job => job.projectId === projectId && job.status === 'running')
  }

  async start(projectId: string, type: string, work: JobWork): Promise<Job> {
    if (this.disposed) throw new Error('插件已卸载，不能启动新任务')
    const active = this.active(projectId)
    if (active) throw new Error(`项目 ${projectId} 正在执行「${active.type}」，请等它结束或先取消`)
    const now = new Date().toISOString()
    const job: Job = {
      id: `job_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`,
      projectId,
      type,
      status: 'running',
      createdAt: now,
      updatedAt: now,
      progress: { done: 0, total: 1, label: '准备中' },
      log: [],
    }
    this.jobs.set(job.id, job)
    const controller = new AbortController()
    this.controllers.set(job.id, controller)
    const running = Promise.resolve().then(() => this.run(job, controller, work))
    this.activeRuns.set(job.id, running)
    void running.then(
      () => this.activeRuns.delete(job.id),
      () => this.activeRuns.delete(job.id),
    )
    await this.persist(true)
    return job
  }

  cancel(id: string): Job | undefined {
    const job = this.jobs.get(id)
    if (!job) return undefined
    const controller = this.controllers.get(job.id)
    if (controller) controller.abort(new Error('用户取消'))
    return job
  }

  async cancelProject(projectId: string): Promise<void> {
    for (const job of this.jobs.values()) {
      if (job.projectId === projectId && job.status === 'running') this.cancel(job.id)
    }
    await this.waitForProject(projectId)
  }

  private async waitForProject(projectId: string): Promise<void> {
    const running = [...this.activeRuns]
      .filter(([id]) => this.jobs.get(id)?.projectId === projectId)
      .map(([, promise]) => promise)
    await Promise.all(running)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    for (const controller of this.controllers.values()) controller.abort(new Error('插件卸载'))
    await Promise.all([...this.activeRuns.values()])
    await this.persistChain.catch(() => undefined)
  }

  private async run(job: Job, controller: AbortController, work: JobWork): Promise<void> {
    const controls: JobControls = {
      signal: controller.signal,
      progress: (done, total, label) => {
        job.progress = { done, total, label }
        job.updatedAt = new Date().toISOString()
        void this.persist()
      },
      log: (line) => {
        job.log = [...job.log.slice(-200), line.slice(0, 2000)]
        job.updatedAt = new Date().toISOString()
      },
    }
    try {
      const result = controller.signal.aborted ? undefined : await work(job, controls)
      if (controller.signal.aborted) {
        job.status = 'cancelled'
        job.error = '任务已取消'
      } else {
        job.status = 'done'
        job.result = result
        job.progress = { done: 1, total: 1, label: '完成' }
        delete job.error
      }
    } catch (error) {
      if (controller.signal.aborted) {
        job.status = 'cancelled'
        job.error = '任务已取消'
      } else {
        job.status = 'failed'
        job.error = error instanceof Error ? error.message : String(error)
        this.logger?.warn?.(`短剧任务失败（${job.type}）：${job.error}`)
      }
    } finally {
      this.controllers.delete(job.id)
      job.updatedAt = new Date().toISOString()
      await this.persist(true).catch(() => undefined)
    }
  }

  private persist(force = false): Promise<void> {
    const now = Date.now()
    if (!force && now - this.lastPersist < 400) return this.persistChain
    this.lastPersist = now
    const rows = [...this.jobs.values()]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, MAX_JOBS)
    const body = JSON.stringify(rows, null, 2) + '\n'
    this.persistChain = this.persistChain
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true })
        await writeFile(this.file, body, 'utf8')
      })
      .catch(() => undefined)
    return this.persistChain
  }
}

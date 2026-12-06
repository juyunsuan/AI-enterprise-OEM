import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { storeFile } from './settings.ts'
import type { CounterKey, MarketingDatabase } from './types.ts'

function emptyDatabase(): MarketingDatabase {
  return {
    version: 1,
    counters: {
      projects: 0,
      questions: 0,
      batches: 0,
      observations: 0,
      topics: 0,
      runs: 0,
      items: 0,
      skills: 0,
      skillRuns: 0,
      artifacts: 0,
      navCategories: 0,
      navItems: 0,
      distributionContents: 0,
      distributionLogs: 0,
      leads: 0,
      outreach: 0,
      followUps: 0,
      wechatArticles: 0,
    },
    projects: [],
    questions: [],
    batches: [],
    observations: [],
    topics: [],
    runs: [],
    skills: [],
    skillRuns: [],
    artifacts: [],
    brandContext: null,
    navCategories: [],
    navItems: [],
    distributionContents: [],
    distributionLogs: [],
    leads: [],
    outreach: [],
    followUps: [],
    wechatArticles: [],
  }
}

/** 读取旧文件时补齐缺失集合，避免结构演进后整库不可用。 */
function normalizeDatabase(raw: unknown): MarketingDatabase {
  const base = emptyDatabase()
  if (!raw || typeof raw !== 'object') return base
  const input = raw as Partial<MarketingDatabase>
  const counters = { ...base.counters, ...(input.counters || {}) }
  return {
    version: 1,
    counters,
    projects: Array.isArray(input.projects) ? input.projects : [],
    questions: Array.isArray(input.questions) ? input.questions : [],
    batches: Array.isArray(input.batches) ? input.batches : [],
    observations: Array.isArray(input.observations) ? input.observations : [],
    topics: Array.isArray(input.topics) ? input.topics : [],
    runs: Array.isArray(input.runs) ? input.runs : [],
    skills: Array.isArray(input.skills) ? input.skills : [],
    skillRuns: Array.isArray(input.skillRuns) ? input.skillRuns : [],
    artifacts: Array.isArray(input.artifacts) ? input.artifacts : [],
    brandContext: input.brandContext && typeof input.brandContext === 'object' ? input.brandContext : null,
    navCategories: Array.isArray(input.navCategories) ? input.navCategories : [],
    navItems: Array.isArray(input.navItems) ? input.navItems : [],
    distributionContents: Array.isArray(input.distributionContents) ? input.distributionContents : [],
    distributionLogs: Array.isArray(input.distributionLogs) ? input.distributionLogs : [],
    leads: Array.isArray(input.leads) ? input.leads : [],
    outreach: Array.isArray(input.outreach) ? input.outreach : [],
    followUps: Array.isArray(input.followUps) ? input.followUps : [],
    wechatArticles: Array.isArray(input.wechatArticles) ? input.wechatArticles : [],
  }
}

/**
 * 本地 JSON 数据库：进程内常驻，写操作串行化并原子落盘。
 * 所有路由与采集任务共用同一个实例，避免并发覆盖。
 */
export class MarketingStore {
  private data: MarketingDatabase | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly file: string = storeFile()) {}

  async init(): Promise<void> {
    try {
      this.data = normalizeDatabase(JSON.parse(await readFile(this.file, 'utf8')))
    } catch {
      this.data = emptyDatabase()
      await this.persist(this.data)
    }
  }

  /** 返回深拷贝，调用方修改不会污染内存库。 */
  snapshot(): MarketingDatabase {
    if (!this.data) throw new Error('营销数据库尚未初始化')
    return structuredClone(this.data)
  }

  /** 串行执行一次写事务；回调抛错时不落盘。 */
  async mutate<T>(work: (db: MarketingDatabase) => T | Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      if (!this.data) throw new Error('营销数据库尚未初始化')
      const draft = structuredClone(this.data)
      const result = await work(draft)
      await this.persist(draft)
      this.data = draft
      return result
    })
    this.queue = task.then(() => undefined, () => undefined)
    return task
  }

  nextId(db: MarketingDatabase, key: CounterKey): number {
    const next = (db.counters[key] || 0) + 1
    db.counters[key] = next
    return next
  }

  private async persist(db: MarketingDatabase): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    const temp = `${this.file}.tmp-${process.pid}-${Date.now()}`
    await writeFile(temp, JSON.stringify(db, null, 2) + '\n', { mode: 0o600 })
    try {
      await rename(temp, this.file)
    } catch {
      await rm(this.file, { force: true })
      await rename(temp, this.file)
    }
  }
}

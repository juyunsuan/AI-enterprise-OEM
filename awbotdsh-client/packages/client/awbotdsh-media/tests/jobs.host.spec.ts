import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JobManager, type JobControls } from '../src/jobs.ts'

const directories: string[] = []

async function manager(): Promise<JobManager> {
  const directory = await mkdtemp(join(tmpdir(), 'drama-jobs-'))
  directories.push(directory)
  return new JobManager(join(directory, 'jobs.json'))
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('drama job lifecycle', () => {
  it('waits for cancelled project work before deletion can continue', async () => {
    const jobs = await manager()
    let release!: () => void
    let aborted!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const observedAbort = new Promise<void>((resolve) => { aborted = resolve })
    const work = vi.fn(async (_job: unknown, controls: JobControls) => {
      controls.signal.addEventListener('abort', () =>{  aborted() }, { once: true })
      await gate
    })
    const job = await jobs.start('project', 'ingest', work)
    let settled = false
    const cancellation = jobs.cancelProject('project').then(() => { settled = true })
    await observedAbort
    expect(settled).toBe(false)
    release()
    await cancellation
    expect(jobs.get(job.id)?.status).toBe('cancelled')
  })

  it('registers pending work before persistence so immediate cancellation cannot start it afterward', async () => {
    const jobs = await manager()
    const work = vi.fn(async () => undefined)
    const starting = jobs.start('project', 'ingest', work)
    const cancellation = jobs.cancelProject('project')
    const job = await starting
    await cancellation
    expect(work).not.toHaveBeenCalled()
    expect(jobs.get(job.id)?.status).toBe('cancelled')
  })

  it('registers pending work before persistence so immediate disposal awaits and cancels it', async () => {
    const jobs = await manager()
    const work = vi.fn(async () => undefined)
    const starting = jobs.start('project', 'ingest', work)
    const disposal = jobs.dispose()
    const job = await starting
    await disposal
    expect(work).not.toHaveBeenCalled()
    expect(jobs.get(job.id)?.status).toBe('cancelled')
  })

  it('awaits active work during disposal and rejects new work', async () => {
    const jobs = await manager()
    let release!: () => void
    let aborted!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const observedAbort = new Promise<void>((resolve) => { aborted = resolve })
    await jobs.start('project', 'ingest', async (_job: unknown, controls: JobControls) => {
      controls.signal.addEventListener('abort', () =>{  aborted() }, { once: true })
      await gate
    })
    let settled = false
    const disposal = jobs.dispose().then(() => { settled = true })
    await observedAbort
    expect(settled).toBe(false)
    release()
    await disposal
    await expect(jobs.start('project', 'ingest', async () => undefined)).rejects.toThrow('插件已卸载')
  })
})

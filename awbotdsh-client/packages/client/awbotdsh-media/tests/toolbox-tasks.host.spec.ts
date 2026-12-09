import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ToolTaskManager } from '../src/toolbox/tasks.js'

const directories: string[] = []

async function manager(): Promise<{ tasks: ToolTaskManager; file: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'drama-toolbox-tasks-'))
  directories.push(dir)
  const file = join(dir, 'tool-tasks.json')
  const tasks = new ToolTaskManager(file)
  await tasks.init()
  return { tasks, file }
}

afterEach(async () => {
  for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe('toolbox task manager', () => {
  it('runs a task to completion and persists the result', async () => {
    const { tasks, file } = await manager()
    const started = tasks.start('project-a', 'oral-script', 'freezone_oral_script', { topic: 'x' }, async () => ({ ok: true }))
    const done = await tasks.wait(started.id)
    expect(done.status).toBe('done')
    expect(done.result).toEqual({ ok: true })
    const persisted = JSON.parse(await readFile(file, 'utf8')) as Array<{ status: string }>
    expect(persisted[0]?.status).toBe('done')
    await tasks.dispose()
  })

  it('records a failure instead of rejecting the caller', async () => {
    const { tasks } = await manager()
    const started = tasks.start('project-a', 'oral-script', 'freezone_oral_script', {}, async () => {
      throw new Error('模型失败')
    })
    const done = await tasks.wait(started.id)
    expect(done.status).toBe('failed')
    expect(done.error).toContain('模型失败')
    await tasks.dispose()
  })

  it('cancels a running task through its abort signal', async () => {
    const { tasks } = await manager()
    const started = tasks.start('project-a', 'video-mix', 'freezone_video_mix', {}, async (_task, controls) => {
      await new Promise((_resolve, reject) => {
        controls.signal.addEventListener('abort', () =>{  reject(new Error('cancelled')) })
      })
      return {}
    })
    await expect.poll(() => tasks.get(started.id)?.status).toBe('running')
    tasks.cancel(started.id)
    const done = await tasks.wait(started.id)
    expect(done.status).toBe('cancelled')
    await tasks.dispose()
  })

  it('marks stale running tasks failed on restart', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'drama-toolbox-tasks-'))
    directories.push(dir)
    const file = join(dir, 'tool-tasks.json')
    await writeFile(file, JSON.stringify([{ id: 'tool_old', projectId: 'p', kind: 'oral-script', taskType: 't', status: 'running', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), input: {}, progress: { done: 0, total: 1, label: '' }, log: [] }]), 'utf8')
    const tasks = new ToolTaskManager(file)
    await tasks.init()
    expect(tasks.get('tool_old')?.status).toBe('failed')
    await tasks.dispose()
  })
})

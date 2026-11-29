import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir, platform } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DramaBackendManager } from '../src/backend/manager.js'
import { defaultSettings } from '../src/settings.js'
import type { DramaSettings } from '../src/types.js'

const processMocks = vi.hoisted(() => ({ spawn: vi.fn(), terminate: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: processMocks.spawn, execFile: vi.fn() }))
vi.mock('../src/backend/process.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/backend/process.js')>(),
  terminateChildTree: processMocks.terminate,
}))

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly pid = undefined
  readonly exitCode: null = null
  readonly signalCode: null = null
  readonly killed = false
  readonly kill = vi.fn(() => true)
}

const directories: string[] = []
const spawned: FakeChild[] = []
const childWaiters: Array<(child: FakeChild) => void> = []
let manager: DramaBackendManager

function nextChild(index = spawned.length): Promise<FakeChild> {
  const existing = spawned[index]
  if (existing) return Promise.resolve(existing)
  return new Promise(resolve => childWaiters.push(resolve))
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })))
  const repo = await mkdtemp(join(tmpdir(), 'drama-backend-'))
  const home = await mkdtemp(join(tmpdir(), 'drama-backend-home-'))
  directories.push(repo, home)
  vi.stubEnv('DSH_HOME', home)
  await mkdir(join(repo, 'src', 'novelvideo'), { recursive: true })
  const cli = platform() === 'win32'
    ? join(repo, '.venv', 'Scripts', 'novelvideo.exe')
    : join(repo, '.venv', 'bin', 'novelvideo')
  await mkdir(dirname(cli), { recursive: true })
  await writeFile(cli, '')
  const settings: DramaSettings = {
    ...defaultSettings(),
    backendEnabled: true,
    backendRepo: repo,
    backendUrl: 'http://127.0.0.1:18780',
  }
  manager = new DramaBackendManager(new Context(), () => settings)
  processMocks.spawn.mockImplementation(() => {
    const child = new FakeChild()
    spawned.push(child)
    for (const resolve of childWaiters.splice(0)) resolve(child)
    return child
  })
  processMocks.terminate.mockImplementation(async (child: FakeChild) => {
    child.emit('close', 0)
  })
})

afterEach(async () => {
  await manager.dispose()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  spawned.length = 0
  childWaiters.length = 0
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('drama backend startup lifecycle', () => {
  it('cancels startup when stopped and does not spawn afterward', async () => {
    const starting = manager.start()
    await nextChild()
    const stopping = manager.stop()
    await vi.advanceTimersByTimeAsync(1201)
    await expect(starting).rejects.toThrow('启动已取消')
    await stopping
    expect(processMocks.spawn).toHaveBeenCalledTimes(1)
    expect(processMocks.terminate).toHaveBeenCalledTimes(1)
  })

  it('creates a fresh startup generation when restarted before the cancelled start settles', async () => {
    const first = manager.start()
    await nextChild()
    const stopping = manager.stop()
    const second = manager.start()
    await nextChild(1)
    const stoppingSecond = manager.stop()
    await vi.advanceTimersByTimeAsync(1201)
    await expect(first).rejects.toThrow('启动已取消')
    await expect(second).rejects.toThrow('启动已取消')
    await Promise.all([stopping, stoppingSecond])
    expect(processMocks.spawn).toHaveBeenCalledTimes(2)
  })

  it('awaits startup cancellation during disposal', async () => {
    const starting = manager.start()
    await nextChild()
    const disposal = manager.dispose()
    await vi.advanceTimersByTimeAsync(1201)
    await expect(starting).rejects.toThrow('启动已取消')
    await disposal
    expect(processMocks.terminate).toHaveBeenCalledTimes(1)
  })
})

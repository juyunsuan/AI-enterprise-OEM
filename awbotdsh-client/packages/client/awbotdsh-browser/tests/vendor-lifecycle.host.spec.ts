import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const actualRelay = require('../src/vendor/proxy-relay.cjs')

describe('browser runtime teardown', () => {
  it('closes windows concurrently and awaits both child exit and relay closure', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'awbotdsh-launch-'))
    const childProcess = require('node:child_process')
    const originalSpawn = childProcess.spawn
    const children: Array<EventEmitter & { pid: number; exitCode: number | null; signalCode: string | null; kill: () => boolean }> = []
    const killed = new Set<unknown>()
    const relayClosures: Array<() => void> = []
    childProcess.spawn = () => {
      const child = Object.assign(new EventEmitter(), {
        pid: 1000 + children.length,
        exitCode: null as number | null,
        signalCode: null as string | null,
        kill: () => {
          killed.add(child)
          if (children.length === 2 && killed.size === 2) {
            // Both kills must arrive before either exit; a sequential close implementation deadlocks here.
            queueMicrotask(() => {
              for (const item of children) {
                item.exitCode = 0
                item.emit('exit', 0)
              }
            })
          }
          return true
        },
      })
      let kills = 0
      const kill = child.kill
      child.kill = () => { kills += 1; return kill() }
      ;(child as any).kills = () => kills
      children.push(child)
      return child
    }
    const dependencies: Array<[string, unknown]> = [
      [require.resolve('../src/vendor/config.cjs'), { get: () => ({ dataDir: directory }) }],
      [require.resolve('../src/vendor/kernels.cjs'), { resolve: () => 'C:/fake/chrome.exe' }],
      [require.resolve('../src/vendor/profiles.cjs'), {
        get: (id: string) => ({ id, name: id }), agentProfile: () => ({ id: 'agent' }), list: () => [],
        proxyCredentials: () => ({ host: '127.0.0.1', port: 1 }), markOpened: () => undefined,
      }],
      [require.resolve('../src/vendor/fingerprint.cjs'), { buildArgs: () => [] }],
      [require.resolve('../src/vendor/chrome-extensions.cjs'), { enabledDirs: () => [] }],
      [require.resolve('../src/vendor/ws-client.cjs'), { waitReady: async () => [{}], closeBrowser: async () => undefined, listPages: async () => [] }],
      [require.resolve('../src/vendor/proxy-relay.cjs'), { startRelay: async () => ({
        port: 1234,
        close: () => new Promise<void>(resolve => relayClosures.push(resolve)),
      }) }],
    ]
    const modulePath = require.resolve('../src/vendor/launch.cjs')
    const previous = dependencies.map(([path]) => require.cache[path])
    const previousLaunch = require.cache[modulePath]
    for (const [path, exports] of dependencies) require.cache[path] = { id: path, filename: path, loaded: true, exports } as any
    delete require.cache[modulePath]
    try {
      const launch = require(modulePath)
      await Promise.all([launch.open('one'), launch.open('two')])
      let finished = false
      const closing = launch.closeAll().then(() => { finished = true })
      await new Promise(resolve => setImmediate(resolve))
      expect(children).toHaveLength(2)
      expect(children.every(child => (child as any).kills() > 0)).toBe(true)
      expect(children.every(child => child.exitCode === 0)).toBe(true)
      expect(relayClosures).toHaveLength(2)
      expect(finished).toBe(false)
      relayClosures.forEach(resolve => resolve())
      await closing
      expect(launch.listOpen()).toEqual([])
    } finally {
      childProcess.spawn = originalSpawn
      delete require.cache[modulePath]
      if (previousLaunch) require.cache[modulePath] = previousLaunch
      dependencies.forEach(([path], index) => {
        if (previous[index]) require.cache[path] = previous[index]
        else delete require.cache[path]
      })
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('relay close resolves only after its listener and tracked socket are gone', async () => {
    const relay = await actualRelay.startRelay({ mode: 'direct' })
    const socket = connect(relay.port, '127.0.0.1')
    await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) })
    const closed = new Promise<void>(resolve => socket.once('close', () => resolve()))
    await relay.close()
    await closed
    await expect(new Promise<void>((resolve, reject) => {
      const probe = connect(relay.port, '127.0.0.1')
      probe.once('connect', () => { probe.destroy(); reject(new Error('relay still listening')) })
      probe.once('error', () => resolve())
    })).resolves.toBeUndefined()
  })
})

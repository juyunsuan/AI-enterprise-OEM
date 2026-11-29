import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { backendEnvironment, terminateChildTree } from '../src/backend/process.js'

const children: ChildProcess[] = []
const descendants: number[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  for (const pid of descendants.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      continue
    }
  }
})

describe('drama backend process ownership', () => {
  it('passes only the environment allowlist and explicit overrides to children', () => {
    vi.stubEnv('DSH_TEST_SECRET', 'do-not-inherit')
    vi.stubEnv('PATH', 'test-path')
    const env = backendEnvironment({ AIPDD_DRAMA_AGENT_TOKEN: 'explicit-token' })
    expect(env.PATH).toBe('test-path')
    expect(env.AIPDD_DRAMA_AGENT_TOKEN).toBe('explicit-token')
    expect(env).not.toHaveProperty('DSH_TEST_SECRET')
  })

  it('waits for the owned child to exit', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    children.push(child)
    await once(child, 'spawn')
    await expect(terminateChildTree(child)).resolves.toBeUndefined()
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true)
  })

  it.runIf(process.platform === 'win32')('terminates Windows descendants with the owned process tree', async () => {
    const child = spawn(process.execPath, ['-e', [
      'const { spawn } = require("node:child_process")',
      'const descendant = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })',
      'console.log(descendant.pid)',
      'setInterval(() => {}, 1000)',
    ].join(';')], { stdio: ['ignore', 'pipe', 'ignore'] })
    children.push(child)
    const [output] = await once(child.stdout!, 'data')
    const pid = Number(String(output).trim())
    expect(Number.isInteger(pid)).toBe(true)
    descendants.push(pid)
    await terminateChildTree(child)
    await expect.poll(() => {
      try {
        process.kill(pid, 0)
        return false
      } catch {
        return true
      }
    }, { timeout: 5000 }).toBe(true)
  })
})

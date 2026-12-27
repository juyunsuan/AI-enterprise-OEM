import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KnowledgeService } from '../../src/knowledge/service.ts'
import type { Host } from '../../src/knowledge/types.ts'

const tempDirs: string[] = []

async function makeDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe('KnowledgeService generating for a missing session', () => {
  it('fails with an actionable Chinese message instead of the raw host error', async () => {
    const sessionId = 'session-a508a5bc-5d5b-4267-aee0-7f7ec6949b2c'
    const host: Host = {
      listSessions: async () => [],
      snapshot: async () => { throw new Error(`session "${sessionId}" not found`) },
    }
    const service = await new KnowledgeService(await makeDir('kb-home-'), host, await makeDir('kb-root-')).init()
    const job = await service.generate(sessionId, 'ai')
    await vi.waitFor(() => { expect(service.jobs.find(row => row.id === job.id)?.status).toBe('failed') })
    await service.dispose()
    const settled = service.jobs.find(row => row.id === job.id)
    expect(settled?.status).toBe('failed')
    expect(settled?.title).toBe('会话不存在或已删除')
    expect(settled?.error).toContain('会话不存在或已被删除')
    expect(settled?.error).not.toMatch(/not found/i)
  })

  it('marks pending entries whose session is gone as missing', async () => {
    const sessionId = 'session-00000000-0000-0000-0000-000000000000'
    const host: Host = {
      listSessions: async () => [],
      snapshot: async () => { throw new Error(`session "${sessionId}" not found`) },
    }
    const home = await makeDir('kb-home-')
    const root = await makeDir('kb-root-')
    const service = await new KnowledgeService(home, host, root).init()
    service.pending[sessionId] = { title: '旧会话', updatedAt: '2026-11-20T00:00:00.000Z' }
    const state = await service.state()
    await service.dispose()
    expect(state.pending[sessionId]).toMatchObject({ title: '旧会话', missing: true })
  })
})

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createProject, listProjects } from '../src/store.ts'
import { TOOLS_WORKSPACE_ID } from '../src/toolbox/spec.ts'

describe('工具空间', () => {
  it('不进入影视画布项目列表', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'drama-tools-workspace-'))
    try {
      await createProject(workspace, {
        id: TOOLS_WORKSPACE_ID,
        title: '工具空间',
        source: '',
        aspectRatio: '9:16',
        targetEpisodes: 1,
        targetBeats: 4,
      })
      await createProject(workspace, {
        id: 'normal',
        title: '正常项目',
        source: '',
        aspectRatio: '9:16',
        targetEpisodes: 1,
        targetBeats: 4,
      })
      const projects = await listProjects(workspace)
      expect(projects.map(project => project.id)).toEqual(['normal'])
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })
})

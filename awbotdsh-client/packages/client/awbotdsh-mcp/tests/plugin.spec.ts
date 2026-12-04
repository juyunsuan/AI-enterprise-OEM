import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-mcp-server', () => ({
  apply: () => undefined,
  inject: ['webServer', 'tools', 'agents', 'attachments', 'systemPrompt'],
  Config: {},
  name: 'mcp-server',
}))

const plugin = await import('@aipdd/dsh-awbotdsh-mcp/src/index.ts')

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string
  dsh?: { id?: string; bundle?: { patch?: string } }
}

describe('AWBotDSH MCP plugin', () => {
  it('is a default-displayable bundle backed by the local MCP server', () => {
    assert.equal(manifest.name, '@aipdd/dsh-awbotdsh-mcp')
    assert.equal(manifest.dsh?.id, 'awbotdsh-mcp')
    assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
    assert.equal(typeof plugin.apply, 'function')
    assert.deepEqual(plugin.inject, ['webServer', 'tools', 'agents', 'attachments', 'systemPrompt'])
  })

  it('mounts one row at the shared MCP path', () => {
    const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
    assert.match(patch, /id: awbotdsh-mcp/u)
    assert.match(patch, /path: \/mcp/u)
  })
})

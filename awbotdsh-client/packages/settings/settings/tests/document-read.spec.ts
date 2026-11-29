import { writeFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { configurationFixture } from './configuration-fixture.ts'

describe('SettingsForms.readDocument', () => {
  it('returns bounded redacted YAML and never the Host path', async () => {
    const { ctx, profile } = await configurationFixture()
    await writeFile(profile.patchPath, `- id: first
  config:
    ordinary: visible
    token: private
    list:
      - name: entry
        token: nested-private
- id: unknown
  config:
    token: unknown-private
`)
    const result = await ctx.settings.readDocument(new AbortController().signal)
    expect(result.redacted).toBe(true)
    expect(result.content).toContain('ordinary: visible')
    expect(result.content.match(/\[REDACTED\]/g)).toHaveLength(3)
    expect(result.content).not.toContain('private')
    expect(result.content).not.toContain(profile.patchPath)
  })

  it('refuses oversized, malformed, invalid UTF-8, and alias-bearing patches', async () => {
    const { ctx, profile } = await configurationFixture()
    await writeFile(profile.patchPath, 'x'.repeat(1024 * 1024 + 1))
    await expect(ctx.settings.readDocument(new AbortController().signal)).rejects.toThrow(/1 MiB/)
    await writeFile(profile.patchPath, '- id: [')
    await expect(ctx.settings.readDocument(new AbortController().signal)).rejects.toThrow()
    await writeFile(profile.patchPath, Buffer.from([0xff]))
    await expect(ctx.settings.readDocument(new AbortController().signal)).rejects.toThrow()
    await writeFile(profile.patchPath, '- &row { id: first }\n- *row\n')
    await expect(ctx.settings.readDocument(new AbortController().signal)).rejects.toThrow(/aliases/)
  })

  it('checks cancellation before file acquisition', async () => {
    const { ctx } = await configurationFixture()
    const abort = new AbortController()
    abort.abort()
    await expect(ctx.settings.readDocument(abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

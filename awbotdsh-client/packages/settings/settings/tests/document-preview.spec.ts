import { describe, expect, it } from 'vitest'
import z from '@deepseek-ai/schemastery'
import { redactSettingsDocument } from '../src/document-preview.ts'

const Adapter = z.object({
  ordinary: z.string(),
  token: z.string().role('secret'),
  list: z.array(z.object({ name: z.string(), token: z.string().role('secret') })),
}) as z<never>
const schemas = new Map([['first', Adapter]])

describe('redactSettingsDocument', () => {
  it('removes declared secrets, comments, and config blocks without a live schema', () => {
    const content = redactSettingsDocument(`# private comment
- id: first
  config:
    ordinary: visible
    token: private
    list:
      - name: entry
        token: nested-private
- id: unknown
  config:
    token: unknown-private
- insert:
    - id: inserted
      config:
        token: inserted-private
`, schemas)
    expect(content).toContain('ordinary: visible')
    expect(content).toContain('name: entry')
    expect(content.match(/\[REDACTED\]/g)).toHaveLength(4)
    expect(content).not.toContain('private')
    expect(content).not.toContain('private comment')
  })

  it('redacts secrets carried by JavaScript-tagged scalars', () => {
    const content = redactSettingsDocument(`- id: first
  config:
    ordinary: visible
    token: !!js process.env.SECRET
    list: []
`, schemas)
    expect(content).not.toContain('process.env.SECRET')
    expect(content).toContain('[REDACTED]')
  })

  it('refuses aliases and merge keys that could retain an unredacted value', () => {
    expect(() => redactSettingsDocument(`- &row
  id: first
  config: { token: private }
- *row
`, schemas)).toThrow(/aliases/)
    expect(() => redactSettingsDocument(`- id: first
  config:
    <<: { token: private }
`, schemas)).toThrow(/merge keys/)
  })

  it('refuses malformed documents and non-sequence roots', () => {
    expect(() => redactSettingsDocument('- id: [', schemas)).toThrow()
    expect(() => redactSettingsDocument('id: first\n', schemas)).toThrow(/sequence/)
  })
})

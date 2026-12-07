import { describe, expect, it } from 'vitest'
import { hiddenDependenciesForRun } from '../src/operations.ts'

describe('installation-owned dependency hiding', () => {
  const hidden = { '@aipdd/dsh-awbotdsh-drama': '0.3.0', '@aipdd/dsh-awbotdsh-market': '0.2.2' }

  it('keeps a remove target visible so pnpm has a dependency to remove', () => {
    expect(hiddenDependenciesForRun(hidden, ['remove', '@aipdd/dsh-awbotdsh-drama'])).toEqual({
      '@aipdd/dsh-awbotdsh-market': '0.2.2',
    })
  })

  it('leaves an add unchanged', () => {
    expect(hiddenDependenciesForRun(hidden, ['add', 'https://example.com/p.tgz'])).toBe(hidden)
  })
})

import { describe, expect, it } from 'vitest'
import { SupplyError } from '../src/errors.ts'
import { AIPDD_KEY_PATTERN, maskKey, validateKeyFormat } from '../src/key.ts'

const KEY = `sk-${'a'.repeat(48)}`

describe('aipdd key', () => {
  it('accepts the platform key shape', () => {
    expect(AIPDD_KEY_PATTERN.test(KEY)).toBe(true)
    expect(validateKeyFormat(`  ${KEY}  `)).toBe(KEY)
  })

  it('rejects blank and malformed keys', () => {
    expect(() => validateKeyFormat('')).toThrow(SupplyError)
    expect(() => validateKeyFormat('sk-short')).toThrow('格式不正确')
    expect(() => validateKeyFormat(`${KEY}x`)).toThrow('格式不正确')
  })

  it('never exposes the full key', () => {
    expect(maskKey(KEY)).toBe('sk-****aaaa')
    expect(maskKey(KEY)).not.toContain('a'.repeat(20))
  })
})

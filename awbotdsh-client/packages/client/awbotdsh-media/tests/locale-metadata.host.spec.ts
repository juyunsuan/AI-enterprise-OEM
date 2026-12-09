import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SHIPPED_LOCALE_IDS } from '../../../../scripts/shipped-locales.ts'

interface PluginMetadata {
  meta: {
    title: string
    description: string
  }
}

function metadata(locale: string): PluginMetadata {
  const file = fileURLToPath(new URL(`../locale/${locale}.json`, import.meta.url))
  return JSON.parse(readFileSync(file, 'utf8')) as PluginMetadata
}

describe('drama locale metadata', () => {
  it('ships complete, distinct package metadata for every host language', () => {
    const english = metadata('en')
    for (const locale of SHIPPED_LOCALE_IDS) {
      const translated = metadata(locale)
      expect(Object.keys(translated.meta).sort()).toEqual(Object.keys(english.meta).sort())
      expect(translated.meta.title.trim()).not.toBe('')
      expect(translated.meta.description.trim()).not.toBe('')
      if (locale !== 'en') {
        expect(translated.meta.title).not.toBe(english.meta.title)
        expect(translated.meta.description).not.toBe(english.meta.description)
      }
    }
    expect(english.meta.description).toMatch(/[.!?]$/u)
  })
})

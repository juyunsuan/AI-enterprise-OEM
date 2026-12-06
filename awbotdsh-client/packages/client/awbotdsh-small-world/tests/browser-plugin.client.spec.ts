import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { describe, expect, it } from 'vitest'
import { apply, inject } from '../src/client/index.tsx'
import { en, NS, zh } from '../src/client/locales.ts'

interface Entry {
  options: { name: string; id?: string; locale?: string; label?: string | (() => string) }
}

function activate(): { ctx: Context; entries: Entry[] } {
  const ctx = new Context()
  const entries: Entry[] = []
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('slots', {
    inject(_name: string, setup: () => unknown) { setup(); return () => {} },
    register(options: Entry['options']) { entries.push({ options }); return () => {} },
  } as never)
  return { ctx, entries }
}

describe('small-world browser composition', () => {
  it('requires the locale and slots services', () => {
    expect(inject).toEqual(['slots', 'locale'])
  })

  it('registers localized main and sidebar entries', async () => {
    const { ctx, entries } = activate()
    await ctx.plugin({ inject: [...inject], apply }).await()
    const sidebar = entries.find(entry => entry.options.name === 'sidebar.panellist')
    const main = entries.find(entry => entry.options.name === 'main')
    expect(sidebar?.options.id).toBe('small-world')
    expect(main?.options.locale).toBe(NS)
    ctx.locale.setLocale('zh')
    expect(resolveSlotLabel(sidebar?.options.label)).toBe(zh.title)
    ctx.locale.setLocale('en')
    expect(resolveSlotLabel(sidebar?.options.label)).toBe(en.title)
  })

  it('offers management and appearance in global settings instead of the main tabs', async () => {
    const { ctx, entries } = activate()
    await ctx.plugin({ inject: [...inject], apply }).await()
    const section = entries.find(entry => entry.options.name === 'settings.section')
    const icon = entries.find(entry => entry.options.name === 'settings.section.icon')
    expect(section?.options.id).toBe('small-world')
    expect(icon?.options.id).toBe('small-world')
    ctx.locale.setLocale('zh')
    expect(resolveSlotLabel(section?.options.label)).toBe(zh.title)
  })

  it('keeps Chinese and English dictionaries key-identical', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})

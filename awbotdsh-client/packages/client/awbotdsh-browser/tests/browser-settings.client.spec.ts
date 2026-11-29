import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { describe, expect, it } from 'vitest'
import { apply, inject } from '../src/client/index.ts'
import { en, NS, zh } from '../src/client/locales.ts'

const SLOT_ID = 'awbotdsh-browser-settings'

interface CapturedEntry {
  options: {
    name: string
    id?: string
    label?: string | (() => string)
    locale?: string
    inject?: () => unknown
  }
  component: unknown
}

function bench(): { ctx: Context; entries: CapturedEntry[] } {
  const ctx = new Context()
  const entries: CapturedEntry[] = []
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('slots', {
    inject(_name: string, setup: () => unknown) {
      setup()
      return () => {}
    },
    register(options: CapturedEntry['options'], component: unknown, inject?: () => unknown) {
      entries.push({ options: inject === undefined ? options : { ...options, inject }, component })
      return () => {}
    },
  } as never)
  return { ctx, entries }
}

describe('browser settings browser half', () => {
  it('declares only the locale and slots services', () => {
    expect(inject).toEqual(['slots', 'locale'])
  })

  it('registers localized settings and icon slots', async () => {
    const { ctx, entries } = bench()
    await ctx.plugin({ inject: [...inject], apply }).await()
    const settings = entries.find(entry => entry.options.name === 'settings.section')
    const icon = entries.find(entry => entry.options.name === 'settings.section.icon')
    expect(settings?.options).toMatchObject({ id: SLOT_ID, locale: NS })
    expect(settings?.options.inject?.()).toMatchObject({
      hooks: { browserSettings: expect.any(Object) },
      load: expect.any(Function),
      execute: expect.any(Function),
      notify: expect.any(Function),
    })
    expect(icon?.options).toMatchObject({ id: SLOT_ID })
    ctx.locale.setLocale('zh')
    expect(resolveSlotLabel(settings?.options.label)).toBe(zh['settings.title'])
    ctx.locale.setLocale('en')
    expect(resolveSlotLabel(settings?.options.label)).toBe(en['settings.title'])
  })

  it('keeps Chinese and English dictionaries key-identical', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})

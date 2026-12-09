// @vitest-environment jsdom
/** The VectCut client half registers one directory row and reads/writes the plugin's `root` config. */
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, inject } from '../src/client/index.tsx'
import { en, NS } from '../src/client/locales.ts'

afterEach(cleanup)

/** 目录行 inject 出来的读写面，与 src/client 里的 DirectoryInjected 对齐。 */
interface DirectoryInjectedFace {
  labels: { label: string }
  read: () => Promise<string>
  write: (path: string) => Promise<void>
  pick: () => Promise<string | null>
}

interface CapturedEntry {
  options: { name: string; id?: string; order?: number; locale?: string; inject?: () => DirectoryInjectedFace }
  component: unknown
}

function bench(): { ctx: Context; entries: CapturedEntry[]; set: ReturnType<typeof vi.fn> } {
  const ctx = new Context()
  const entries: CapturedEntry[] = []
  const set = vi.fn(async () => true)
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('slots', {
    inject(_name: string, setup: () => unknown) { setup(); return () => {} },
    register(options: CapturedEntry['options'], component: unknown) {
      entries.push({ options, component })
      return () => {}
    },
  } as never)
  ctx.provide('configForms', {
    get: () => ({ getSnapshot: () => ({ value: { root: '/data' } }), set }),
  } as never)
  ctx.provide('uiWorkspace', { pickDirectory: async () => '/picked' } as never)
  return { ctx, entries, set }
}

describe('awbotdsh-vectcut client half', () => {
  it('declares the services its directory row needs', () => {
    expect(inject).toEqual(['slots', 'locale', 'configForms', 'uiWorkspace'])
  })

  it('registers one directory row that reads and writes the root config', async () => {
    const { ctx, entries, set } = bench()
    await ctx.plugin({ inject: [...inject], apply }).await()
    const row = entries.find(entry => entry.options.name === 'settings.app.directories')
    expect(row?.options).toMatchObject({ id: 'awbotdsh-vectcut', order: 2, locale: NS })
    const injected = row?.options.inject?.()
    if (!injected) throw new Error('directory row inject missing')
    expect(await injected.read()).toBe('/data')
    await injected.write('/next')
    expect(set).toHaveBeenCalledWith('root', '/next')
    expect(await injected.pick()).toBe('/picked')
    expect(injected.labels.label).toBe(en['directoryRow.label'])
  })

  it('surfaces a failed write', async () => {
    const { ctx, entries, set } = bench()
    set.mockResolvedValue(false)
    await ctx.plugin({ inject: [...inject], apply }).await()
    const injected = entries.find(entry => entry.options.name === 'settings.app.directories')?.options.inject?.()
    if (!injected) throw new Error('directory row inject missing')
    await expect(injected.write('/nope')).rejects.toThrow(en['directoryRow.failed'])
  })
})

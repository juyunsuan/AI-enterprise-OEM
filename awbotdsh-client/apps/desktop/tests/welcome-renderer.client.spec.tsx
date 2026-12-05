// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { Welcome } from '../src/client/WelcomePage.tsx'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveDesktopLocale } from '../src/locale.ts'

const html = readFileSync(join(import.meta.dirname, '../renderer/welcome.html'), 'utf8')
afterEach(cleanup)

function mount(language = 'zh-CN') {
  cleanup()
  const api = {
    ...resolveDesktopLocale(language),
    openSettings: vi.fn(async () => {}),
  }
  const mounted = render(<Welcome api={api} />)
  const button = (id: string) => document.querySelector<HTMLButtonElement>(id)!
  const copy = () => {
    const heading = document.querySelector('main')!.getAttribute('aria-labelledby')!
    return [
      document.title, document.querySelector('img')!.alt,
      document.getElementById(heading)!.textContent,
      document.querySelector('#welcome-description')!.textContent,
      ...[...document.querySelectorAll('button')].filter(item => item.closest('[hidden]') === null)
        .map(item => `${item.textContent || item.getAttribute('aria-label')}${item.disabled ? ' [disabled]' : ''}`),
      '',
    ].join('\n')
  }
  return { document, api, button, copy, unmount: mounted.unmount }
}

describe('desktop welcome presentation', () => {
  it.each(['zh-CN', 'en'])('renders the %s settings entry without an account login', async (language) => {
    const view = mount(language)
    expect(view.document.documentElement.lang).toBe(language)
    expect(view.document.querySelector('img')!.getAttribute('src')).toBe('assets/welcome-brand.svg')
    expect(view.document.body.textContent).not.toContain(view.api.messages.welcomeSignIn)
    expect(view.document.querySelector('input')).toBeNull()
    await expect(view.copy()).toMatchFileSnapshot(`./expected/welcome/${language}.expected.txt`)
  })

  it('opens the API aggregation section from the primary action', () => {
    const view = mount()
    fireEvent.click(view.button('#api-aggregation'))
    expect(view.api.openSettings).toHaveBeenCalledExactlyOnceWith('awbotdsh-api')
    expect(view.button('#api-aggregation').disabled).toBe(true)
    expect(view.button('#api-key').disabled).toBe(true)
  })

  it('opens the model section from the API key action', () => {
    const view = mount('en')
    fireEvent.click(view.button('#api-key'))
    expect(view.api.openSettings).toHaveBeenCalledExactlyOnceWith('models')
  })

  it('re-enables the entry when the workspace cannot open', async () => {
    const view = mount()
    const failed = Promise.withResolvers<undefined>()
    view.api.openSettings = vi.fn(() => failed.promise)
    fireEvent.click(view.button('#api-key'))
    expect(view.button('#api-key').disabled).toBe(true)
    failed.reject(new Error('workspace unavailable'))
    await vi.waitFor(() => { expect(view.button('#api-key').disabled).toBe(false) })
    fireEvent.click(view.button('#api-key'))
    expect(view.api.openSettings).toHaveBeenCalledTimes(2)
  })

  it('keeps visible copy in the shell dictionaries and denies network access', () => {
    expect([...html.matchAll(/>([^<]*\p{L}[^<]*)</gu)]).toEqual([])
    expect(html).toContain("default-src 'none'")
    expect(html).toContain("form-action 'none'")
  })
})

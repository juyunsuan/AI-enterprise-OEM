// @vitest-environment jsdom
/**
 * 数字资产面板 · 产物与文件页签：默认打开内嵌产物工作台 iframe，src 指向同源深链并带 embed=1；
 * 内嵌 iframe 经传入的 connectFrame 接入宿主消息协议，卸载时断开连接；
 * 切到其它页签后不渲染 iframe。
 */
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssetsPanel } from '../src/client/assets.tsx'
import { zh } from '../src/client/locales.ts'

const t = ((key: keyof typeof zh): string => zh[key]) as never

const STATUS = {
  localRoot: '', rootCheck: null, cloudSource: 'platform', oss: {}, platformReady: true, providers: {},
  p2p: { enabled: false, online: false, peers: 0 },
}

function stubFetch(): void {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response
    if (url.endsWith('/status')) return ok(STATUS)
    if (url.endsWith('/local')) return ok({ items: [] })
    if (url.endsWith('/cloud')) return ok({ items: [], total: 0 })
    return ok({})
  }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('digital assets artifacts tab', () => {
  it('opens the artifacts tab by default with an embedded workbench iframe', async () => {
    stubFetch()
    const connectFrame = vi.fn((_frame: HTMLIFrameElement) => vi.fn())
    render(createElement(AssetsPanel, { t, connectFrame } as never))

    const tab = await screen.findByRole('button', { name: zh['assets.artifactsTab'] })
    expect(tab.getAttribute('aria-pressed')).toBe('true')
    const frame = document.querySelector('iframe')
    expect(frame).not.toBeNull()
    expect(frame?.getAttribute('src')).toBe('/intelligent-work/daily?view=artifacts&aiSurface=side&embed=1')
    expect(frame?.getAttribute('title')).toBe(zh['assets.artifactsTab'])
    await waitFor(() => { expect(connectFrame).toHaveBeenCalledWith(frame) })
  })

  it('disconnects the frame when switching away and keeps other tabs working', async () => {
    stubFetch()
    const dispose = vi.fn()
    const connectFrame = vi.fn((_frame: HTMLIFrameElement) => dispose)
    render(createElement(AssetsPanel, { t, connectFrame } as never))
    await screen.findByRole('button', { name: zh['assets.artifactsTab'] })
    await waitFor(() => { expect(connectFrame).toHaveBeenCalledTimes(1) })

    fireEvent.click(screen.getByRole('button', { name: zh['assets.localTab'] }))
    expect(document.querySelector('iframe')).toBeNull()
    expect(dispose).toHaveBeenCalledTimes(1)

    // 切回产物与文件：重新渲染 iframe 并重新连接。
    fireEvent.click(screen.getByRole('button', { name: zh['assets.artifactsTab'] }))
    expect(document.querySelector('iframe')?.getAttribute('src')).toContain('view=artifacts')
    await waitFor(() => { expect(connectFrame).toHaveBeenCalledTimes(2) })
  })

  it('lists local assets after switching to the local tab', async () => {
    stubFetch()
    render(createElement(AssetsPanel, { t } as never))
    await screen.findByRole('button', { name: zh['assets.artifactsTab'] })
    fireEvent.click(screen.getByRole('button', { name: zh['assets.localTab'] }))
    expect((await screen.findAllByText(zh['assets.rootUnset'])).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: zh['assets.localTab'] }).getAttribute('aria-pressed')).toBe('true')
  })
})

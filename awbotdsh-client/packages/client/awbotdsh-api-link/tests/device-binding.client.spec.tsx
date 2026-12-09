// @vitest-environment jsdom
/**
 * 「设置 → 账号与余额 → 设备绑定」卡片的退出登录：已登录/已配对时提供入口，
 * 二次确认后走 Host 路由 /api/platform/link/logout 并广播刷新事件；取消确认不发请求。
 */
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createElement as h } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'

const BOUND = {
  baseUrl: 'https://platform.test', username: '张三', siteName: '测试站点',
  loggedIn: true, paired: true,
  servers: [{ baseUrl: 'https://platform.test', username: '张三', siteName: '测试站点', paired: true, active: true }],
}
const UNBOUND = { baseUrl: '', username: '', siteName: '', loggedIn: false, paired: false, servers: [] }

type Component = () => ReturnType<typeof h>

/** 按 URL 尾段区分 action，应答宿主链路的 status/logout。 */
function jsonOf(payload: Record<string, unknown>): Response {
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
}

/** 以最小 slots/locale 运行时启动本插件，取出注入 settings.account.top 的卡片组件。 */
async function panel(): Promise<Component> {
  const ctx = new Context()
  const entries: Array<{ name: string; component: Component }> = []
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('slots', {
    inject(_name: string, setup: () => unknown) { setup(); return () => {} },
    register(options: { name: string }, component: Component) {
      entries.push({ name: options.name, component })
      return () => {}
    },
  } as never)
  await ctx.plugin({ inject: [...inject], apply }).await()
  const entry = entries.find(candidate => candidate.name === 'settings.account.top')
  if (!entry) throw new Error('设备绑定卡片未注册到 settings.account.top')
  return entry.component
}

/** 已绑定开局，退出成功后所有应答改为未绑定；记录调用过的 action 顺序。 */
function stubBoundFetch(): { calls: string[]; fetchMock: ReturnType<typeof vi.fn> } {
  const calls: string[] = []
  let bound = true
  const fetchMock = vi.fn(async (input: unknown) => {
    const action = String(input).split('/').pop() ?? ''
    calls.push(action)
    if (action === 'logout') bound = false
    return jsonOf(bound ? BOUND : UNBOUND)
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('设备绑定卡片的退出登录', () => {
  it('已登录时显示退出入口，确认后调用宿主路由并广播刷新', async () => {
    const { calls, fetchMock } = stubBoundFetch()
    vi.stubGlobal('confirm', vi.fn(() => true))
    const dispatched: string[] = []
    const original = window.dispatchEvent.bind(window)
    window.dispatchEvent = (event: Event) => { dispatched.push(event.type); return original(event) }
    render(h(await panel()))
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))
    await waitFor(() => { expect(calls).toContain('logout') })
    expect(fetchMock).toHaveBeenCalledWith('/api/platform/link/logout', expect.objectContaining({ method: 'POST' }))
    expect(dispatched).toContain('awbotdsh-link-changed')
    await waitFor(() => { expect(screen.queryByRole('button', { name: '退出登录' })).toBeNull() })
    expect(screen.getByText('尚未绑定')).toBeTruthy()
  })

  it('取消二次确认时不发起退出请求', async () => {
    const { calls } = stubBoundFetch()
    vi.stubGlobal('confirm', vi.fn(() => false))
    render(h(await panel()))
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))
    expect(calls).not.toContain('logout')
    expect(screen.getByRole('button', { name: '退出登录' })).toBeTruthy()
  })

  it('未绑定时不提供退出入口', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonOf(UNBOUND)))
    render(h(await panel()))
    await waitFor(() => { expect(screen.getByText('尚未绑定')).toBeTruthy() })
    expect(screen.queryByRole('button', { name: '退出登录' })).toBeNull()
  })
})

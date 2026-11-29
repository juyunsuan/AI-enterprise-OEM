/** 首次使用引导：已有任意 API Key 时不再拦截，登录平台账号或添加 API Key 均不强制。 */
import { createElement as h, useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'

export const inject = ['slots', 'remote']

export function apply(ctx: Context): void {
  const SEEN_KEY = 'awbotdsh.welcome.seen.v1'
  const seen = (): boolean => {
    try {
      return localStorage.getItem(SEEN_KEY) === '1'
    } catch {
      return false
    }
  }
  const markSeen = (): void => {
    try {
      localStorage.setItem(SEEN_KEY, '1')
    } catch {
      /* 隐私模式禁用 localStorage 时只在本次会话生效 */
    }
  }

  async function keyState(): Promise<'yes' | 'no' | 'unknown'> {
    try {
      const response = await fetch('/api/awbotdsh/welcome', { cache: 'no-store' })
      if (!response.ok) return 'unknown'
      const data = await response.json().catch(() => null)
      if (typeof data?.keyConfigured !== 'boolean') return 'unknown'
      return data.keyConfigured ? 'yes' : 'no'
    } catch {
      return 'unknown'
    }
  }

  function Welcome({ complete, openSection }: { complete: () => void; openSection: (id: string) => void }): any {
    const [phase, setPhase] = useState<'checking' | 'show' | 'done' | 'hidden'>('checking')
    const completed = useRef(false)
    const finish = (): void => {
      markSeen()
      if (completed.current) return
      completed.current = true
      complete()
      setPhase('done')
    }

    useEffect(() => {
      let alive = true
      let attempt = 0
      let timer: any = null
      const check = async (): Promise<void> => {
        if (!alive) return
        if (seen()) {
          finish()
          return
        }
        const state = await keyState()
        if (!alive) return
        if (state === 'yes') {
          finish()
          return
        }
        if (state === 'no') {
          setPhase('show')
          return
        }
        // Host 连接还没就绪：继续探测，不把未知状态当成“未配置”。
        if (attempt++ < 8 && timer === null) {
          timer = setTimeout(() => {
            timer = null
            void check()
          }, attempt < 4 ? 400 : 1200)
        } else if (attempt > 8) {
          setPhase('hidden')
        }
      }
      void check()
      const offs = [
        (ctx.remote as any).$on?.('credentials/reference-updated', () => { attempt = 0; void check() }),
        (ctx.remote as any).$on?.('credentials/record-updated', () => { attempt = 0; void check() }),
      ]
      return () => {
        alive = false
        if (timer !== null) clearTimeout(timer)
        for (const off of offs) {
          try {
            off?.()
          } catch {
            /* 已释放 */
          }
        }
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    if (phase !== 'show') return null
    const go = (section: string): void => { finish(); openSection(section) }
    return h(
      'div',
      { style: { position: 'fixed', inset: 0, zIndex: 2147483000, background: 'var(--dsw-alias-bg-mask-3,rgba(15,23,42,.48))', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 } },
      h(
        'div',
        { style: { width: 'min(460px, 100%)', background: 'var(--dsw-alias-bg-layer-2,#fff)', color: 'var(--dsw-alias-label-primary,#111827)', borderRadius: 14, padding: 24, boxShadow: '0 18px 50px rgba(15,23,42,.3)', display: 'flex', flexDirection: 'column', gap: 16, border: '1px solid var(--dsw-alias-border-l2,#d1d5db)' } },
        h('div', { style: { fontSize: 18, fontWeight: 650 } }, '开始使用'),
        h('div', { style: { fontSize: 14, lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary,#374151)' } },
          '登录平台账号，或添加 API Key，即可开始使用。你的项目和文件保存在本地。'),
        h('div', { style: { display: 'flex', gap: 10, justifyContent: 'flex-end' } },
          h('button', { type: 'button', style: { border: '1px solid var(--dsw-alias-border-l2,#d1d5db)', background: 'var(--dsw-alias-bg-layer-3,#fff)', color: 'inherit', borderRadius: 8, padding: '8px 14px', font: 'inherit', cursor: 'pointer' }, onClick: () => go('models') }, '添加 API Key'),
          h('button', { type: 'button', style: { border: '0', background: 'var(--dsw-alias-button-primary-fill,#111827)', color: 'var(--dsw-alias-label-primary-inverted,#fff)', borderRadius: 8, padding: '8px 14px', font: 'inherit', cursor: 'pointer' }, onClick: () => go('awbotdsh-link') }, '设备绑定')
        )
      )
    )
  }

  ctx.slots.inject('settings.onboarding', () =>
    ctx.slots.register({ name: 'settings.onboarding', id: 'awbotdsh-welcome', order: -200 }, Welcome as any)
  )
}

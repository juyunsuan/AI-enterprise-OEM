/**
 * 数字分身（Client 半）：设置 → 数字分身。
 * 本机人设库：名称、说明、系统提示词；供 Agent 读取并采用。
 */
import { createElement as h, useEffect, useState } from 'react'
import { IconPersonalizationOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'

export const inject = ['slots']

async function api(action: string, payload: Record<string, unknown> = {}): Promise<any> {
  const res = await fetch('/api/persona/' + action, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: action, ...payload }),
  })
  const data = await res.json().catch(() => null)
  if (!data || data.error) throw new Error((data && data.error) || '请求失败')
  return data
}

type Persona = { id: string; name: string; description: string; prompt: string }

function Panel(): ReturnType<typeof h> {
  const [items, setItems] = useState<Persona[]>([])
  const [form, setForm] = useState<Persona>({ id: '', name: '', description: '', prompt: '' })
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const load = async (): Promise<void> => {
    try {
      setItems((await api('list')).items || [])
    } catch (error: any) {
      setMessage(error.message)
    }
  }
  useEffect(() => {
    void load()
  }, [])

  const save = async (): Promise<void> => {
    setBusy(true)
    setMessage('')
    try {
      await api('save', form)
      setForm({ id: '', name: '', description: '', prompt: '' })
      setMessage('已保存')
      await load()
    } catch (error: any) {
      setMessage(error.message)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (id: string): Promise<void> => {
    if (!window.confirm('删除这个数字分身？')) return
    try {
      await api('remove', { id })
      await load()
    } catch (error: any) {
      setMessage(error.message)
    }
  }

  const row = { display: 'flex', gap: 8, alignItems: 'center' as const, flexWrap: 'wrap' as const }
  const input = {
    flex: 1, minWidth: 0, borderRadius: 8, padding: '7px 10px', font: 'inherit', fontSize: 13,
    border: '1px solid var(--dsw-alias-border-l2,#d1d5db)',
    background: 'var(--dsw-alias-bg-layer-3,#fff)', color: 'inherit',
  }
  const area = { ...input, minHeight: 120, resize: 'vertical' as const }
  const button = {
    border: '1px solid var(--dsw-alias-border-l2,#d1d5db)', background: 'var(--dsw-alias-bg-layer-3,#fff)',
    color: 'inherit', borderRadius: 8, padding: '6px 12px', font: 'inherit', fontSize: 13, cursor: 'pointer',
  }
  const primary = {
    ...button, background: 'var(--dsw-alias-button-primary-fill,#111827)',
    color: 'var(--dsw-alias-label-primary-inverted,#fff)', borderColor: 'transparent',
  }

  return h(
    'div',
    {
      style: {
        display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 760, padding: 16, borderRadius: 12,
        border: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', background: 'var(--dsw-alias-bg-layer-2,#fff)',
      },
    },
    h('div', { style: row }, h('strong', { style: { fontSize: 16 } }, '数字分身'), h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)' } }, '本机人设与提示词，Agent 可按需读取')),
    h('div', { style: row }, h('input', { style: input, placeholder: '名称', value: form.name, onChange: (e: any) => setForm({ ...form, name: e.target.value }) })),
    h('div', { style: row }, h('input', { style: input, placeholder: '一句话说明', value: form.description, onChange: (e: any) => setForm({ ...form, description: e.target.value }) })),
    h('textarea', { style: area, placeholder: '系统提示词：身份、语气、边界、输出格式…', value: form.prompt, onChange: (e: any) => setForm({ ...form, prompt: e.target.value }) }),
    h('div', { style: row },
      h('button', { style: primary, disabled: busy || !form.name.trim(), onClick: () => void save() }, form.id ? '更新' : '新建'),
      form.id ? h('button', { style: button, onClick: () => setForm({ id: '', name: '', description: '', prompt: '' }) }, '取消') : null,
      h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)' } }, message)
    ),
    ...items.map((item) =>
      h('div', { key: item.id, style: { border: '1px solid var(--dsw-alias-border-l2,#e5e7eb)', borderRadius: 10, padding: 10, display: 'flex', gap: 8, alignItems: 'center', background: 'var(--dsw-alias-bg-layer-3,#fff)' } },
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('div', { style: { fontWeight: 600, fontSize: 13 } }, item.name),
          h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#6b7280)' } }, item.description || ''),
          h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-caption,#9ca3af)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, item.prompt)
        ),
        h('button', { style: button, onClick: () => setForm(item) }, '编辑'),
        h('button', { style: button, onClick: () => void remove(item.id) }, '删除')
      )
    )
  )
}

function PersonaPicker({ sessionId }: { sessionId: string }): ReturnType<typeof h> | null {
  const [items, setItems] = useState<Persona[]>([])
  const [activeId, setActiveId] = useState('')
  useEffect(() => {
    if (!sessionId) return
    let alive = true
    void (async () => {
      try {
        const list = (await api('list')).items || []
        const current = await api('active', { sessionId })
        if (!alive) return
        setItems(list)
        setActiveId(String(current.personaId || ''))
      } catch {
        /* 人设库不可读时不显示控件 */
      }
    })()
    return () => { alive = false }
  }, [sessionId])
  if (!items.length) return null
  return h('label', {
    title: '选择本会话使用的数字分身',
    style: { display: 'inline-flex', alignItems: 'center', gap: 4, height: 24, padding: '0 6px', borderRadius: 6, color: 'var(--dsw-alias-label-secondary)', fontSize: 12, maxWidth: 180 },
  },
    h(IconPersonalizationOutlineRegular, { size: 14 }),
    h('select', {
      value: activeId,
      onChange: (event: any) => {
        const id = event.target.value
        setActiveId(id)
        void api('active', { sessionId, id })
      },
      style: { border: 0, background: 'transparent', color: 'inherit', font: 'inherit', fontSize: 12, maxWidth: 140, outline: 'none', cursor: 'pointer' },
    },
      h('option', { value: '' }, '不使用分身'),
      ...items.map((item) => h('option', { key: item.id, value: item.id }, item.name))
    )
  )
}

export function apply(ctx: Context): void {
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register({ name: 'settings.section', id: 'awbotdsh-persona', order: 36, label: '数字分身' }, Panel)
  )
  ;(ctx.slots as any).inject('conversation.input.left', () =>
    (ctx.slots as any).register({ name: 'conversation.input.left', id: 'awbotdsh-persona-picker', order: 20, inject: (sessionId: string) => ({ sessionId }) }, PersonaPicker)
  )
  ctx.slots.inject('settings.section.icon', () =>
    ctx.slots.register({ name: 'settings.section.icon', id: 'awbotdsh-persona' }, ({ size }: any) => h(IconPersonalizationOutlineRegular, { size }))
  )
}
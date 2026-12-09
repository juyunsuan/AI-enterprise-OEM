import { describe, expect, it, vi } from 'vitest'
import { apply } from '../src/client/index.ts'

interface Registered {
  name: string
  id?: string
  key?: string
}

function fakeCtx (registrations: Registered[]): unknown {
  return {
    effect: (fn: () => unknown) => { fn() },
    on: () => () => {},
    locale: {
      register: vi.fn(),
      bind: () => (key: string) => key,
      subscribe: () => () => {},
      getLocale: () => ({ active: 'zh' }),
    },
    slots: {
      inject: (_name: string, fn: () => void) => { fn() },
      register: (spec: Registered) => {
        registrations.push(spec)
        return () => {}
      },
    },
  }
}

describe('insight client entry', () => {
  it('registers the workbench, sidebar and settings slots with locale bindings', () => {
    const registrations: Registered[] = []
    apply(fakeCtx(registrations) as never)
    const names = registrations.map(item => item.name)
    expect(names).toContain('main')
    expect(names).toContain('sidebar.panellist')
    expect(names).toContain('settings.app.application')
    // 数字分身只做通用设置里的卡片，不再占用设置左侧菜单。
    expect(registrations.find(item => item.id === 'awbotdsh-persona')).toMatchObject({ name: 'settings.app.general', order: 3 })
    expect(registrations.find(item => item.name === 'main')?.key).toBe('awbotdsh-insight')
  })
})

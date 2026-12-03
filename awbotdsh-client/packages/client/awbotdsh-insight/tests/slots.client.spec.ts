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
    expect(names).toContain('settings.section')
    expect(names).toContain('settings.section.icon')
    expect(registrations.find(item => item.name === 'main')?.key).toBe('awbotdsh-insight')
  })
})

// @vitest-environment jsdom
/**
 * 三栏工作台页签：宿主通过页签导航参数带来的提示词会写进对话输入框，
 * autoSend=true 时自动提交；同一份提示词不重复发送，空提示词不触碰输入框。
 */
import { createElement } from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AiCodingWorkbench } from '../src/client/ai-coding.tsx'

interface InputActions {
  setDraft: ReturnType<typeof vi.fn>
  submit: ReturnType<typeof vi.fn>
  captureInsertion: ReturnType<typeof vi.fn>
  insertText: ReturnType<typeof vi.fn>
}

function mount(params: { prompt?: string; autoSend?: boolean } | undefined): {
  inputActions: InputActions
  rerenderWith: (next: { prompt?: string; autoSend?: boolean } | undefined) => void
} {
  const inputActions: InputActions = {
    setDraft: vi.fn(),
    submit: vi.fn(),
    captureInsertion: vi.fn(() => ({ draftRev: 1 })),
    insertText: vi.fn(() => true),
  }
  let navigation = params === undefined ? undefined : { params }
  const props = (): Record<string, unknown> => ({
    renderFactorySlot: () => null,
    sessionId: 'session-1',
    inputActions,
    t: (key: string) => key,
    useTabInfo: () => ({ tab: { navigation } }),
  })
  const view = render(createElement(AiCodingWorkbench as never, props()))
  return {
    inputActions,
    rerenderWith: (next) => {
      navigation = next === undefined ? undefined : { params: next }
      view.rerender(createElement(AiCodingWorkbench as never, props()))
    },
  }
}

async function tick(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 10))
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('AI coding workbench prompt delivery', () => {
  it('writes the navigation prompt into the composer and does not submit without autoSend', async () => {
    const { inputActions } = mount({ prompt: '分析一下资产' })
    await tick()
    expect(inputActions.setDraft).toHaveBeenCalledWith('分析一下资产')
    expect(inputActions.submit).not.toHaveBeenCalled()
  })

  it('submits automatically when autoSend is true', async () => {
    const { inputActions } = mount({ prompt: '分析一下资产', autoSend: true })
    await tick()
    expect(inputActions.setDraft).toHaveBeenCalledWith('分析一下资产')
    expect(inputActions.submit).toHaveBeenCalledTimes(1)
  })

  it('ignores an absent or empty prompt and does not resend the same prompt', async () => {
    const { inputActions, rerenderWith } = mount(undefined)
    await tick()
    expect(inputActions.setDraft).not.toHaveBeenCalled()
    expect(inputActions.submit).not.toHaveBeenCalled()

    rerenderWith({ prompt: '同一份提示词', autoSend: true })
    await tick()
    expect(inputActions.submit).toHaveBeenCalledTimes(1)

    // 同一份提示词（相同内容与 autoSend）重新渲染不会再次发送。
    rerenderWith({ prompt: '同一份提示词', autoSend: true })
    await tick()
    expect(inputActions.submit).toHaveBeenCalledTimes(1)
  })
})

import { describe, expect, it, vi } from 'vitest'
import { claimDesktopSingleInstance, type DesktopSingleInstanceApplication } from '../src/single-instance.ts'

describe('desktop single-instance ownership', () => {
  it('quits a second process without registering lifecycle work', () => {
    const quit = vi.fn()
    const on = vi.fn()
    const application = {
      requestSingleInstanceLock: () => false,
      quit,
      on,
    } satisfies DesktopSingleInstanceApplication

    expect(claimDesktopSingleInstance(application, vi.fn())).toBe(false)
    expect(quit).toHaveBeenCalledOnce()
    expect(on).not.toHaveBeenCalled()
  })

  it('routes a later launch to the primary process', () => {
    let secondInstance: (() => void) | undefined
    const focus = vi.fn()
    const application = {
      requestSingleInstanceLock: () => true,
      quit: vi.fn(),
      on: vi.fn((_event: 'second-instance', listener: () => void) => { secondInstance = listener }),
    } satisfies DesktopSingleInstanceApplication

    expect(claimDesktopSingleInstance(application, focus)).toBe(true)
    secondInstance?.()
    expect(focus).toHaveBeenCalledOnce()
  })

  it('hands the later launch command line to the owner callback before focusing', () => {
    let secondInstance: ((event: unknown, commandLine?: string[], workingDirectory?: string) => void) | undefined
    const focus = vi.fn()
    const received = vi.fn()
    const application = {
      requestSingleInstanceLock: () => true,
      quit: vi.fn(),
      on: vi.fn((_event: 'second-instance', listener: typeof secondInstance) => { secondInstance = listener }),
    } satisfies DesktopSingleInstanceApplication

    expect(claimDesktopSingleInstance(application, focus, received)).toBe(true)
    secondInstance?.({}, ['AWBotDSH.exe', 'C:\\docs\\报告.docx'], 'C:\\docs')
    expect(received).toHaveBeenCalledWith(['AWBotDSH.exe', 'C:\\docs\\报告.docx'], 'C:\\docs')
    expect(focus).toHaveBeenCalledOnce()

    received.mockClear()
    secondInstance?.({}, undefined, undefined)
    expect(received).not.toHaveBeenCalled()
    expect(focus).toHaveBeenCalledTimes(2)
  })
})

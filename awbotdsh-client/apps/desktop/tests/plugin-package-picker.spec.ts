import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, IpcMainInvokeEvent, OpenDialogReturnValue } from 'electron'
import { DESKTOP_IPC } from '../src/ipc.ts'

const electron = vi.hoisted(() => ({
  handle: vi.fn<(channel: string, handler: (event: IpcMainInvokeEvent) => Promise<string | null>) => void>(),
  showOpenDialog: vi.fn<(window: BrowserWindow, options: unknown) => Promise<OpenDialogReturnValue>>(),
}))
const extract = vi.hoisted(() => vi.fn<(archive: string, options: { dir: string }) => Promise<void>>())
vi.mock('electron', () => ({ ipcMain: { handle: electron.handle }, dialog: electron }))
vi.mock('extract-zip', () => ({ default: extract }))
const { installDesktopPluginPackagePicker, resolvePluginPackage } = await import('../src/plugin-package-picker.ts')

beforeEach(() => { vi.resetAllMocks() })

function fixture() {
  const frame = { url: 'dsh-app://app/' }
  const window = {
    webContents: { mainFrame: frame },
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
  }
  let current: BrowserWindow | undefined = window as unknown as BrowserWindow
  installDesktopPluginPackagePicker(() => current)
  expect(electron.handle.mock.calls[0]?.[0]).toBe(DESKTOP_IPC.pluginPackagePick)
  const handler = electron.handle.mock.calls[0]![1]
  const event = { sender: window.webContents, senderFrame: frame } as unknown as IpcMainInvokeEvent
  return { window, frame, event, handler, detach: () => { current = undefined } }
}

describe('Desktop plugin package picker', () => {
  it('returns a selected tarball path unchanged', async () => {
    await expect(resolvePluginPackage('/tmp/plugin-1.0.0.tgz')).resolves.toBe('/tmp/plugin-1.0.0.tgz')
    await expect(resolvePluginPackage('/tmp/plugin-1.0.0.tar.gz')).resolves.toBe('/tmp/plugin-1.0.0.tar.gz')
    expect(extract).not.toHaveBeenCalled()
  })

  it('unpacks a zip and names the single nested package root', async () => {
    extract.mockImplementation(async (_archive, { dir }) => {
      await mkdir(join(dir, 'plugin-main', 'src'), { recursive: true })
      await writeFile(join(dir, 'plugin-main', 'package.json'), '{}\n')
    })
    await expect(resolvePluginPackage('/tmp/plugin-main.zip')).resolves.toMatch(/plugin-main$/u)
  })

  it('keeps a zip root that already holds package.json', async () => {
    extract.mockImplementation(async (_archive, { dir }) => {
      await writeFile(join(dir, 'package.json'), '{}\n')
    })
    await expect(resolvePluginPackage('/tmp/plugin.zip')).resolves.toMatch(/dsh-plugin-/u)
  })

  it('refuses a file the chooser filter does not offer', async () => {
    await expect(resolvePluginPackage('/tmp/plugin.rar')).rejects.toThrow(/\.tgz or \.zip/u)
  })

  it('restores and focuses the parent window and shares an unanswered dialog', async () => {
    const f = fixture()
    f.window.isMinimized.mockReturnValue(true)
    let settle!: (value: OpenDialogReturnValue) => void
    electron.showOpenDialog.mockImplementation(() => new Promise((resolve) => { settle = resolve }))
    const first = f.handler(f.event)
    const second = f.handler(f.event)
    expect(electron.showOpenDialog).toHaveBeenCalledExactlyOnceWith(f.window, {
      properties: ['openFile'], filters: [{ name: 'Plugin packages', extensions: ['tgz', 'gz', 'zip'] }],
    })
    expect(f.window.restore).toHaveBeenCalledOnce()
    expect(f.window.show).toHaveBeenCalledOnce()
    expect(f.window.focus).toHaveBeenCalledOnce()
    settle({ canceled: false, filePaths: ['/tmp/plugin.tgz'] })
    await expect(Promise.all([first, second])).resolves.toEqual(['/tmp/plugin.tgz', '/tmp/plugin.tgz'])
    electron.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
    await expect(f.handler(f.event)).resolves.toBeNull()
  })

  it('rejects other windows, subframes, and shell or remote pages', async () => {
    const f = fixture()
    await expect(f.handler({ ...f.event, sender: {} } as IpcMainInvokeEvent)).rejects.toThrow('unowned renderer')
    await expect(f.handler({ ...f.event, senderFrame: {} } as IpcMainInvokeEvent)).rejects.toThrow('unowned renderer')
    for (const url of ['dsh-app://shell/startup.html', 'https://example.com/', 'http://127.0.0.1/']) {
      f.frame.url = url
      await expect(f.handler(f.event)).rejects.toThrow('unowned renderer')
    }
    f.window.isDestroyed.mockReturnValue(true)
    await expect(f.handler(f.event)).rejects.toThrow('unowned renderer')
    f.detach()
    await expect(f.handler(f.event)).rejects.toThrow('unowned renderer')
    expect(electron.showOpenDialog).not.toHaveBeenCalled()
  })
})

/** Window-owned local plugin package choosers for the Plugins page. */

import extract from 'extract-zip'
import { access, mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { DESKTOP_IPC, assertDesktopSender } from './ipc.ts'

const PLUGIN_PACKAGE_FILTERS = [{ name: 'Plugin packages', extensions: ['tgz', 'gz', 'zip'] }]

async function hasPackageJson(directory: string): Promise<boolean> {
  try {
    await access(join(directory, 'package.json'))
    return true
  } catch {
    // The directory is not the package root; its parent may still contain one.
    return false
  }
}

/**
 * Unpack a plugin zip into a private temporary directory and name the package root.
 * @param archive - absolute path of the selected zip.
 * @returns The extracted directory containing `package.json`, or the archive root when no single root exists.
 */
export async function unpackPluginZip(archive: string): Promise<string> {
  const target = await mkdtemp(join(tmpdir(), 'dsh-plugin-'))
  await extract(archive, { dir: target })
  if (await hasPackageJson(target)) return target
  const entries = await readdir(target, { withFileTypes: true })
  const roots: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('__MACOSX')) continue
    const candidate = join(target, entry.name)
    if (await hasPackageJson(candidate)) roots.push(candidate)
  }
  return roots.length === 1 ? roots[0] ?? target : target
}

/**
 * Resolve a selected local plugin package into a path the install dialog accepts.
 * @param path - absolute path chosen by the operator.
 * @returns A tarball path, or the root of an unpacked zip.
 * @throws {Error} for an extension the chooser does not offer.
 */
export async function resolvePluginPackage(path: string): Promise<string> {
  const name = basename(path).toLowerCase()
  if (name.endsWith('.zip')) return unpackPluginZip(path)
  if (name.endsWith('.tgz') || name.endsWith('.tar.gz')) return path
  throw new Error('dsh desktop: select a .tgz or .zip plugin package')
}

/**
 * Install the application-lifetime plugin package chooser IPC handler.
 * @param getWindow - Current local application window; shell pages and subframes cannot open dialogs.
 */
export function installDesktopPluginPackagePicker(getWindow: () => BrowserWindow | undefined): void {
  const pending = new WeakMap<BrowserWindow, Promise<string | null>>()
  ipcMain.handle(DESKTOP_IPC.pluginPackagePick, async (event) => {
    const window = getWindow()
    if (window === undefined || window.isDestroyed() || event.sender !== window.webContents
      || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('dsh desktop: rejected plugin package picker from an unowned renderer')
    }
    assertDesktopSender(event, ['app'])
    const existing = pending.get(window)
    if (existing !== undefined) return existing
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    const result = dialog.showOpenDialog(window, {
      properties: ['openFile'],
      filters: PLUGIN_PACKAGE_FILTERS,
    }).then(async ({ canceled, filePaths }) => {
      if (window.isDestroyed() || canceled) return null
      const selected = filePaths[0]
      if (selected === undefined) return null
      const path = await resolvePluginPackage(selected)
      return window.isDestroyed() ? null : path
    }).finally(() => { pending.delete(window) })
    pending.set(window, result)
    return result
  })
}

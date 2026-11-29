import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, rm, cp, copyFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type {
  DesktopPackageKernelVerification,
} from '@deepseek-ai/dsh-desktop-publisher/desktop-fingerprint-kernel-evidence.ts'
import type { DesktopFingerprintKernelEvidence } from '@deepseek-ai/dsh-desktop-publisher/desktop-upload-types.ts'
import type { DesktopAutoUpdateTarget as DesktopPackageTargetName } from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'
import { inspectDesktopFingerprintKernel } from './desktop-fingerprint-kernel.mjs'

const execute = promisify(execFile)
const require = createRequire(import.meta.url)

export interface DesktopPackageKernelReaderOptions {
  readonly extract?: (packagePath: string, directory: string, target: DesktopPackageTargetName) => Promise<string>
}

async function files(directory: string): Promise<string[]> {
  const result: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) result.push(...await files(path))
    else if (entry.isFile()) result.push(path)
  }
  return result
}

const MAX_ARCHIVE_ENTRIES = 200_000
const MAX_ARCHIVE_BYTES = 8 * 1024 ** 3

/** Reject linked, unsafe or oversized archive inventories before extraction. */
export function validateDesktopArchiveListing(listing: string): void {
  if (/^(?:Symbolic Link|Hard Link|Reparse Point) = .+/mu.test(listing)
    || /^Attributes = .*\blrwx/mu.test(listing)) throw new Error('package kernel: archive links are not accepted')
  const seen = new Set<string>()
  const records = listing.trimEnd().split(/\r?\n\r?\n/u)
  let bytes = 0
  const paths = [...listing.matchAll(/^Path = (.+)\r?$/gmu)].map(match => match[1]!.replace(/\r$/u, '').replaceAll('\\', '/'))
  if (paths.length === 0 || paths.length > MAX_ARCHIVE_ENTRIES) throw new Error('package kernel: archive entry count exceeds the limit')
  for (const [index, path] of paths.entries()) {
    if (seen.has(path.toLowerCase())) throw new Error('package kernel: duplicate archive path')
    seen.add(path.toLowerCase())
    if (path.startsWith('/') || /[\x00-\x1f:*?"<>|]/u.test(path) || path.split('/').some(part => part === ''
      || part === '.' || part === '..' || /[. ]$/u.test(part)
      || /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(part))) {
      throw new Error('package kernel: unsafe archive path')
    }
    const record = records[index]
    if (record === undefined) throw new Error('package kernel: archive inventory is inconsistent')
    if (/^Folder = \+$/mu.test(record)) continue
    const size = /^Size = (\d+)$/mu.exec(record)?.[1]
    if (size === undefined) throw new Error('package kernel: archive file size is missing')
    bytes += Number(size)
    if (!Number.isSafeInteger(bytes) || bytes > MAX_ARCHIVE_BYTES) throw new Error('package kernel: archive expands beyond the byte limit')
  }
}

async function sevenZip() {
  const { getPath7za } = require('app-builder-lib/out/toolsets/7zip.js') as { getPath7za: () => Promise<string> }
  return getPath7za()
}

async function archiveInventory(packagePath: string): Promise<void> {
  const tool = await sevenZip()
  const environment = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/KEY|SECRET|TOKEN|PASSWORD|^NODE_OPTIONS$|^NODE_PATH$/iu.test(name)))
  const { stdout } = await execute(tool, ['l', '-slt', '-ba', '-sccUTF-8', '--', packagePath], {
    env: environment, windowsHide: true, timeout: 120_000, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8',
  })
  validateDesktopArchiveListing(stdout)
}

async function extractWindows(packagePath: string, directory: string): Promise<string> {
  const tool = await sevenZip()
  const environment = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/KEY|SECRET|TOKEN|PASSWORD|^NODE_OPTIONS$|^NODE_PATH$/iu.test(name)))
  const run = (args: string[]) => execute(tool, args, {
    env: environment, windowsHide: true, timeout: 120_000, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8',
  })
  await archiveInventory(packagePath)
  const outer = join(directory, 'installer')
  await mkdir(outer)
  await run(['x', '-y', '-bd', '-bso0', '-bsp0', `-o${outer}`, '--', packagePath])
  const payloads = (await files(outer)).filter(path => /^app-.*\.7z$/iu.test(basename(path)))
  if (payloads.length !== 1) throw new Error('package kernel: expected exactly one NSIS application payload')
  await archiveInventory(payloads[0]!)
  const payload = join(directory, 'application')
  await mkdir(payload)
  await run(['x', '-y', '-bd', '-bso0', '-bsp0', `-o${payload}`, '--', payloads[0]!])
  return payload
}

async function extractDefault(packagePath: string, directory: string, target: DesktopPackageTargetName): Promise<string> {
  const extension = basename(packagePath).split('.').pop()?.toLowerCase()
  if (extension === 'exe') {
    if (process.platform !== 'win32' || target !== 'win-x64') throw new Error('package kernel: EXE verification requires a Windows host')
    return extractWindows(packagePath, directory)
  }
  if (process.platform !== 'darwin' || !target.startsWith('mac-')) throw new Error('package kernel: macOS verification requires a macOS host')
  if (extension === 'zip') {
    await archiveInventory(packagePath)
    const output = join(directory, 'application')
    await mkdir(output)
    await execute('/usr/bin/ditto', ['-x', '-k', packagePath, output], { timeout: 120_000 })
    return output
  }
  if (extension !== 'dmg') throw new Error('package kernel: unsupported installer format')
  const mount = join(directory, 'mount')
  let mounted = false
  try {
    await execute('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, packagePath], { timeout: 120_000 })
    mounted = true
    const applications = (await readdir(mount, { withFileTypes: true })).filter(entry => entry.isDirectory() && entry.name.endsWith('.app'))
    if (applications.length !== 1) throw new Error('package kernel: expected exactly one application in the disk image')
    const output = join(directory, 'application')
    await cp(join(mount, applications[0]!.name), output, { recursive: true, verbatimSymlinks: true })
    return output
  } finally {
    if (mounted) await execute('/usr/bin/hdiutil', ['detach', mount], { timeout: 120_000 })
  }
}

async function packageDigest(path: string): Promise<{ size: number; sha512: string }> {
  const hash = createHash('sha512')
  let size = 0
  for await (const chunk of createReadStream(path)) {
    size += chunk.length
    hash.update(chunk)
  }
  return { size, sha512: hash.digest('base64') }
}

async function kernelRoots(directory: string): Promise<string[]> {
  const result: string[] = []
  let entries = 0
  let bytes = 0
  async function visit(current: string): Promise<void> {
    const details = await lstat(current)
    if (details.isSymbolicLink() || !details.isDirectory()) throw new Error('package kernel: extracted directory links are not accepted')
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      entries++
      if (entries > MAX_ARCHIVE_ENTRIES) throw new Error('package kernel: extracted entry count exceeds the limit')
      if (entry.isSymbolicLink()) throw new Error('package kernel: extracted directory links are not accepted')
      if (entry.isDirectory()) {
        if (entry.name === 'kernels' && basename(current) === 'resources') result.push(path)
        else await visit(path)
      } else if (entry.isFile()) {
        bytes += (await lstat(path)).size
        if (!Number.isSafeInteger(bytes) || bytes > MAX_ARCHIVE_BYTES) throw new Error('package kernel: extracted tree exceeds the byte limit')
      }
    }
  }
  await visit(directory)
  return result
}

/** Extract and verify the kernel in final installer bytes; never executes the installer or kernel. */
export async function verifyDesktopPackageFingerprintKernel(
  input: DesktopPackageKernelVerification,
  options: DesktopPackageKernelReaderOptions = {},
): Promise<DesktopFingerprintKernelEvidence> {
  const details = await lstat(input.packagePath)
  if (!details.isFile() || details.isSymbolicLink()) throw new Error('package kernel: installer must be a regular file')
  const temporary = await mkdtemp(join(tmpdir(), 'desktop-package-kernel-'))
  try {
    const frozen = join(temporary, basename(input.packagePath))
    await copyFile(input.packagePath, frozen)
    const before = await packageDigest(frozen)
    if (before.size !== input.packageSize || before.sha512 !== input.packageSha512) {
      throw new Error('package kernel: installer size or SHA-512 differs from approved evidence')
    }
    const extracted = await (options.extract ?? extractDefault)(resolve(frozen), temporary, input.targetName)
    const roots = await kernelRoots(extracted)
    if (roots.length !== 1) throw new Error(`package kernel: expected exactly one resources/kernels tree, found ${roots.length}`)
    const platform = input.targetName === 'win-x64' ? 'win32' : 'darwin'
    const arch = input.targetName === 'mac-arm64' ? 'arm64' : 'x64'
    const actual = await inspectDesktopFingerprintKernel(roots[0]!, platform, arch)
    for (const field of ['version', 'executableSha256', 'licenseSha256', 'treeSha256'] as const) {
      if (actual[field] !== input.evidence[field]) throw new Error(`package kernel: final installer ${field} differs from approved evidence`)
    }
    const after = await packageDigest(frozen)
    if (after.size !== before.size || after.sha512 !== before.sha512) throw new Error('package kernel: installer changed during verification')
    return { version: actual.version, executableSha256: actual.executableSha256,
      licenseSha256: actual.licenseSha256, treeSha256: actual.treeSha256 }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

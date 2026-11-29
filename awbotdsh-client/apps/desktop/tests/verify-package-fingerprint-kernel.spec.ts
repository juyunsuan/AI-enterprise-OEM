import { createHash } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { DesktopFingerprintKernelEvidence } from '@deepseek-ai/dsh-desktop-publisher/desktop-upload-types.ts'
import {
  DESKTOP_FINGERPRINT_KERNEL_ENV,
  DESKTOP_FINGERPRINT_KERNEL_LICENSE,
  prepareDesktopFingerprintKernel,
} from '../scripts/desktop-fingerprint-kernel.mjs'
import { validateDesktopArchiveListing, verifyDesktopPackageFingerprintKernel } from '../scripts/verify-package-fingerprint-kernel.ts'

const VERSION = '150.0.7871.186'
const roots: string[] = []

function executableFixture(): Buffer {
  const bytes = Buffer.alloc(1024)
  bytes.writeUInt16LE(0x5a4d)
  bytes.writeUInt32LE(64, 60)
  bytes.write('PE\0\0', 64, 'ascii')
  bytes.writeUInt16LE(0x8664, 68)
  bytes.writeUInt16LE(1, 70)
  bytes.writeUInt16LE(240, 84)
  bytes.writeUInt16LE(0x0022, 86)
  bytes.writeUInt16LE(0x20b, 88)
  bytes.writeUInt32LE(0x1000, 104)
  bytes.writeUInt32LE(0x1000, 120)
  bytes.writeUInt32LE(0x200, 124)
  bytes.writeUInt32LE(0x2000, 144)
  bytes.writeUInt32LE(0x200, 148)
  bytes.writeUInt16LE(16, 196)
  bytes.write('.text', 328, 'ascii')
  bytes.writeUInt32LE(0x200, 336)
  bytes.writeUInt32LE(0x1000, 340)
  bytes.writeUInt32LE(0x200, 344)
  bytes.writeUInt32LE(0x200, 348)
  bytes.writeUInt32LE(0x60000020, 364)
  bytes[0x200] = 0xc3
  return bytes
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'package-kernel-'))
  roots.push(root)
  const source = join(root, 'external', VERSION)
  const staged = join(root, 'staging', 'kernels')
  const packagePath = join(root, 'installer.exe')
  await mkdir(join(source, 'resources'), { recursive: true })
  await writeFile(join(source, 'chrome.exe'), executableFixture())
  await writeFile(join(source, 'chrome.dll'), 'runtime fixture')
  await writeFile(join(source, 'resources', 'resources.pak'), 'resource fixture')
  await writeFile(join(source, DESKTOP_FINGERPRINT_KERNEL_LICENSE), 'license fixture')
  const descriptor = await prepareDesktopFingerprintKernel(
    { [DESKTOP_FINGERPRINT_KERNEL_ENV]: source }, 'win32', 'x64', staged,
  )
  const evidence: DesktopFingerprintKernelEvidence = {
    version: descriptor.version, executableSha256: descriptor.executableSha256,
    licenseSha256: descriptor.licenseSha256, treeSha256: descriptor.treeSha256,
  }
  const bytes = Buffer.from('final installer fixture')
  await writeFile(packagePath, bytes)
  return { root, staged, packagePath, bytes, evidence, input: {
    packagePath, targetName: 'win-x64' as const, evidence,
    packageSize: bytes.length, packageSha512: createHash('sha512').update(bytes).digest('base64'),
  } }
}

async function expectRemoved(path: string) {
  await expect(lstat(path)).rejects.toMatchObject({ code: 'ENOENT' })
}

it.each([
  'AWBotDSH.app/Contents/Resources/resources/kernels/chrome.exe\nAWBotDSH.app/Contents/Resources/resources/kernels/CHROME.EXE\n',
  '../escape\n',
  '/absolute\n',
  'AWBotDSH.app/Contents/Resources/resources/kernels/../kernels/chrome.exe\n',
])('rejects duplicate or unsafe archive paths before extraction', (listing) => {
  const inventory = listing.trimEnd().split('\n').map(path => `Path = ${path}\nSize = 1\n`).join('\n')
  expect(() => {
    validateDesktopArchiveListing(inventory)
  }).toThrow(/duplicate|unsafe archive path/u)
})

it('rejects an archive whose declared expansion exceeds the byte limit', () => {
  expect(() => {
    validateDesktopArchiveListing(`Path = payload.bin\nSize = ${8 * 1024 ** 3 + 1}\n`)
  }).toThrow(/byte limit/u)
})

it('rejects missing file sizes and archive links before extraction', () => {
  expect(() => {
    validateDesktopArchiveListing('Path = payload.bin\n')
  }).toThrow(/size is missing/u)
  expect(() => {
    validateDesktopArchiveListing('Path = payload.bin\nSize = 1\nSymbolic Link = target\n')
  }).toThrow(/archive links/u)
})

it('accepts bounded files and directory records in an archive inventory', () => {
  expect(() => {
    validateDesktopArchiveListing('Path = resources\nFolder = +\n\nPath = resources/kernels\nSize = 1024\n')
  }).not.toThrow()
})

it('verifies the kernel extracted from approved final installer bytes and removes its temporary directory', async () => {
  const f = await fixture()
  let temporary = ''
  const actual = await verifyDesktopPackageFingerprintKernel(f.input, { extract: async (_packagePath, directory) => {
    temporary = directory
    const resources = join(directory, 'resources')
    await mkdir(resources)
    await cp(f.staged, join(resources, 'kernels'), { recursive: true })
    return resources
  } })
  expect(actual).toEqual(f.evidence)
  await expectRemoved(temporary)
})

it.each(['missing', 'license', 'runtime', 'executable', 'extra-root'] as const)('rejects a final installer whose extracted kernel has %s changes', async (state) => {
  const f = await fixture()
  let temporary = ''
  await expect(verifyDesktopPackageFingerprintKernel(f.input, { extract: async (_packagePath, directory) => {
    temporary = directory
    const resources = join(directory, 'resources')
    const kernels = join(resources, 'kernels')
    await mkdir(resources)
    await cp(f.staged, kernels, { recursive: true })
    const version = join(kernels, VERSION)
    if (state === 'missing') await rm(kernels, { recursive: true })
    if (state === 'license') await writeFile(join(version, DESKTOP_FINGERPRINT_KERNEL_LICENSE), 'changed license')
    if (state === 'runtime') await writeFile(join(version, 'chrome.dll'), 'changed runtime')
    if (state === 'executable') {
      const path = join(version, 'chrome.exe')
      const bytes = await readFile(path)
      bytes[bytes.length - 1]! ^= 0xff
      await writeFile(path, bytes)
    }
    if (state === 'extra-root') {
      await mkdir(join(resources, 'alternate'))
      await cp(f.staged, join(resources, 'alternate', 'resources', 'kernels'), { recursive: true })
    }
    return resources
  } })).rejects.toThrow(state === 'missing' || state === 'extra-root'
    ? /exactly one resources\/kernels tree/u : /differs from approved evidence/u)
  await expectRemoved(temporary)
})

it.each(['size', 'sha512'] as const)('rejects a final installer with changed %s before extraction', async (field) => {
  const f = await fixture()
  let extracted = false
  await expect(verifyDesktopPackageFingerprintKernel({ ...f.input,
    ...(field === 'size' ? { packageSize: f.input.packageSize + 1 } : { packageSha512: 'wrong' }),
  }, { extract: async () => { extracted = true; return f.root } })).rejects.toThrow(/size or SHA-512/u)
  expect(extracted).toBe(false)
})

it('rejects an installer symlink without following it', async () => {
  const f = await fixture()
  const alias = join(f.root, 'installer-link.exe')
  await symlink(f.packagePath, alias)
  await expect(verifyDesktopPackageFingerprintKernel({ ...f.input, packagePath: alias })).rejects.toThrow(/regular file/u)
})

it('rejects extracted directory links and removes the temporary directory', async () => {
  const f = await fixture()
  let temporary = ''
  await expect(verifyDesktopPackageFingerprintKernel(f.input, { extract: async (_packagePath, directory) => {
    temporary = directory
    const resources = join(directory, 'resources')
    await mkdir(resources)
    await symlink(f.staged, join(resources, 'kernels'), process.platform === 'win32' ? 'junction' : 'dir')
    return resources
  } })).rejects.toThrow(/directory links/u)
  await expectRemoved(temporary)
})

it('ignores replacement of the retained installer after its frozen verification copy is created', async () => {
  const f = await fixture()
  let temporary = ''
  const actual = await verifyDesktopPackageFingerprintKernel(f.input, { extract: async (_packagePath, directory) => {
    temporary = directory
    await writeFile(f.packagePath, 'replacement retained installer')
    const resources = join(directory, 'resources')
    await mkdir(resources)
    await cp(f.staged, join(resources, 'kernels'), { recursive: true })
    return resources
  } })
  expect(actual).toEqual(f.evidence)
  expect(await readFile(f.packagePath, 'utf8')).toBe('replacement retained installer')
  await expectRemoved(temporary)
})

it('rejects installer mutation during extraction and removes the temporary directory', async () => {
  const f = await fixture()
  let temporary = ''
  await expect(verifyDesktopPackageFingerprintKernel(f.input, { extract: async (packagePath, directory) => {
    temporary = directory
    await writeFile(packagePath, 'changed after approval')
    const resources = join(directory, 'resources')
    await mkdir(resources)
    await cp(f.staged, join(resources, 'kernels'), { recursive: true })
    return resources
  } })).rejects.toThrow(/changed during verification/u)
  await expectRemoved(temporary)
})

it('removes the temporary directory when extraction fails', async () => {
  const f = await fixture()
  let temporary = ''
  await expect(verifyDesktopPackageFingerprintKernel(f.input, { extract: async (_packagePath, directory) => {
    temporary = directory
    throw new Error('extraction failed')
  } })).rejects.toThrow('extraction failed')
  await expectRemoved(temporary)
})

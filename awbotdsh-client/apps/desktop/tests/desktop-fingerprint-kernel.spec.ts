import { createHash } from 'node:crypto'
import { chmod, cp, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import {
  DESKTOP_FINGERPRINT_KERNEL_ENV,
  DESKTOP_FINGERPRINT_KERNEL_LICENSE,
  freezeDesktopFingerprintKernelInput,
  inspectDesktopFingerprintKernel,
  prepareDesktopFingerprintKernel,
  readDesktopFingerprintKernelInput,
  validateDesktopFingerprintExecutable,
  validateDesktopFingerprintMachOCode,
  verifyPackagedDesktopFingerprintKernel,
  verifySignedPackagedDesktopFingerprintKernel,
} from '../scripts/desktop-fingerprint-kernel.mjs'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'

const roots: string[] = []
const VERSION = '150.0.7871.186'

async function fixture(platform: 'win32' | 'darwin' = 'win32', arch: 'x64' | 'arm64' = 'x64') {
  const root = await mkdtemp(join(tmpdir(), 'desktop-kernel-'))
  roots.push(root)
  const source = join(root, 'external', VERSION)
  const executable = platform === 'win32' ? 'chrome.exe' : 'Chromium'
  await mkdir(join(source, 'resources'), { recursive: true })
  await writeFile(join(source, executable), executableFixture(platform, arch))
  await writeFile(join(source, platform === 'win32' ? 'chrome.dll' : 'Chromium Framework'), `${platform} runtime fixture`)
  await writeFile(join(source, 'resources', 'resources.pak'), 'resource fixture')
  await writeFile(join(source, DESKTOP_FINGERPRINT_KERNEL_LICENSE), 'upstream license fixture')
  if (platform === 'darwin') await chmod(join(source, executable), 0o755)
  return { root, source, executable, platform, arch, destination: join(root, 'target', 'kernels') }
}

function executableFixture(platform: 'win32' | 'darwin', arch: 'x64' | 'arm64'): Buffer {
  const bytes = Buffer.alloc(1024)
  if (platform === 'win32') {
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
    bytes.writeUInt32LE(16, 196)
    bytes.write('.text', 328, 'ascii')
    bytes.writeUInt32LE(0x200, 336)
    bytes.writeUInt32LE(0x1000, 340)
    bytes.writeUInt32LE(0x200, 344)
    bytes.writeUInt32LE(0x200, 348)
    bytes.writeUInt32LE(0x60000020, 364)
    bytes[0x200] = 0xc3
    return bytes
  }
  const cpu = arch === 'x64' ? 0x01000007 : 0x0100000c
  bytes.writeUInt32LE(0xfeedfacf)
  bytes.writeUInt32LE(cpu, 4)
  bytes.writeUInt32LE(2, 12)
  bytes.writeUInt32LE(2, 16)
  bytes.writeUInt32LE(176, 20)
  bytes.writeUInt32LE(0x19, 32)
  bytes.writeUInt32LE(152, 36)
  bytes.write('__TEXT', 40, 'ascii')
  bytes.writeBigUInt64LE(0x100000000n, 56)
  bytes.writeBigUInt64LE(0x1000n, 64)
  bytes.writeBigUInt64LE(0n, 72)
  bytes.writeBigUInt64LE(BigInt(bytes.length), 80)
  bytes.writeUInt32LE(7, 88)
  bytes.writeUInt32LE(5, 92)
  bytes.writeUInt32LE(1, 96)
  bytes.write('__text', 104, 'ascii')
  bytes.write('__TEXT', 120, 'ascii')
  bytes.writeBigUInt64LE(0x100000200n, 136)
  bytes.writeBigUInt64LE(1n, 144)
  bytes.writeBigUInt64LE(0x200n, 152)
  bytes.writeUInt32LE(0x80000400, 168)
  bytes.writeUInt32LE(0x80000028, 184)
  bytes.writeUInt32LE(24, 188)
  bytes.writeBigUInt64LE(0x200n, 192)
  bytes[0x200] = 0xc3
  return bytes
}

function universalFixture(): Buffer {
  const x64 = executableFixture('darwin', 'x64')
  const arm64 = executableFixture('darwin', 'arm64')
  const universal = Buffer.alloc(4096 + x64.length + arm64.length)
  universal.writeUInt32BE(0xcafebabe)
  universal.writeUInt32BE(2, 4)
  universal.writeUInt32BE(0x01000007, 8)
  universal.writeUInt32BE(4096, 16)
  universal.writeUInt32BE(x64.length, 20)
  universal.writeUInt32BE(0x0100000c, 28)
  universal.writeUInt32BE(4096 + x64.length, 36)
  universal.writeUInt32BE(arm64.length, 40)
  x64.copy(universal, 4096)
  arm64.copy(universal, 4096 + x64.length)
  return universal
}

function environment(source: string | undefined): NodeJS.ProcessEnv {
  return source === undefined ? {} : { [DESKTOP_FINGERPRINT_KERNEL_ENV]: source }
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function expectStagedKernel(platform: 'win32' | 'darwin', arch: 'x64' | 'arm64') {
  const input = await fixture(platform, arch)
  const staged = await prepareDesktopFingerprintKernel(environment(input.source), platform, arch, input.destination)
  const executable = `${VERSION}/${input.executable}`
  const license = `${VERSION}/${DESKTOP_FINGERPRINT_KERNEL_LICENSE}`
  expect(staged).toMatchObject({ version: VERSION, executable, license })
  expect(staged.executableSha256).toMatch(/^[a-f0-9]{64}$/u)
  expect(staged.licenseSha256).toMatch(/^[a-f0-9]{64}$/u)
  expect(staged.treeSha256).toMatch(/^[a-f0-9]{64}$/u)
  expect(JSON.parse(await readFile(join(input.destination, 'AWBOTDSH_KERNEL.json'), 'utf8'))).toMatchObject({
    schemaVersion: 1, version: VERSION, executableSha256: staged.executableSha256,
  })
  expect(await readFile(join(input.destination, 'README.md'), 'utf8')).toContain('必须内置可用的指纹 Chromium 内核')
  const resources = join(input.root, 'installed', 'resources')
  await cp(input.destination, join(resources, 'kernels'), { recursive: true })
  expect(await verifyPackagedDesktopFingerprintKernel(resources, platform, arch, input.destination)).toEqual(staged)
}

it('freezes a raw kernel tree that later source changes cannot alter', async () => {
  const input = await fixture()
  const destination = join(input.root, `frozen-${VERSION}`)
  const frozen = await freezeDesktopFingerprintKernelInput(environment(input.source), 'win32', 'x64', destination)
  const original = await readFile(join(input.source, input.executable))
  await writeFile(join(input.source, input.executable), 'replacement after freeze')
  expect(await inspectDesktopFingerprintKernel(destination, 'win32', 'x64')).toEqual(frozen)
  await expect(readFile(join(destination, 'AWBOTDSH_KERNEL.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  await writeFile(join(input.source, input.executable), original)
  await expect(freezeDesktopFingerprintKernelInput(environment(input.source), 'win32', 'x64', destination))
    .rejects.toThrow(/already exists/u)
})

it('stages and verifies a complete win32 fingerprint kernel', () => expectStagedKernel('win32', 'x64'))
it.skipIf(process.platform === 'win32')('stages and verifies a complete darwin fingerprint kernel', () => expectStagedKernel('darwin', 'x64'))
it.skipIf(process.platform === 'win32')('stages and verifies a complete darwin arm64 fingerprint kernel', () => expectStagedKernel('darwin', 'arm64'))

it('rejects arbitrary bytes and a PE binary for the wrong architecture', async () => {
  const input = await fixture()
  const path = join(input.source, input.executable)
  await writeFile(path, 'not an executable')
  await expect(readDesktopFingerprintKernelInput(environment(input.source), 'win32', 'x64')).rejects.toThrow(/Windows PE/u)
  const wrongArchitecture = executableFixture('win32', 'x64')
  wrongArchitecture.writeUInt16LE(0xaa64, 68)
  await writeFile(path, wrongArchitecture)
  await expect(readDesktopFingerprintKernelInput(environment(input.source), 'win32', 'x64')).rejects.toThrow(/Windows x64 PE32\+/u)
})

it.each([
  ['renamed DLL', (bytes: Buffer) => { bytes.writeUInt16LE(bytes.readUInt16LE(86) | 0x2000, 86) }, /Windows x64 PE32\+/u],
  ['truncated section data', (bytes: Buffer) => { bytes.writeUInt32LE(0x1000, 348) }, /PE section range/u],
  ['entry point outside a code section', (bytes: Buffer) => { bytes.writeUInt32LE(0x1800, 104) }, /entry point/u],
  ['entry point in a virtual zero-fill tail', (bytes: Buffer) => {
    bytes.writeUInt32LE(0x1000, 336)
    bytes.writeUInt32LE(0x1800, 104)
    return bytes
  }, /entry point/u],
  ['non-executable entry section', (bytes: Buffer) => { bytes.writeUInt32LE(0x40000020, 364) }, /entry point/u],
] as const)('rejects a Windows executable with %s', async (_label, mutate, message) => {
  const input = await fixture()
  const bytes = executableFixture('win32', 'x64')
  mutate(bytes)
  await writeFile(join(input.source, input.executable), bytes)
  await expect(readDesktopFingerprintKernelInput(environment(input.source), 'win32', 'x64')).rejects.toThrow(message)
})

it('rejects a header-only Windows PE fixture', async () => {
  const input = await fixture()
  await writeFile(join(input.source, input.executable), executableFixture('win32', 'x64').subarray(0, 512))
  await expect(readDesktopFingerprintKernelInput(environment(input.source), 'win32', 'x64')).rejects.toThrow(/PE section range/u)
})

it('rejects a macOS executable without the requested CPU slice', () => {
  expect(() => { validateDesktopFingerprintExecutable(executableFixture('darwin', 'arm64'), 'fixture', 'darwin', 'x64') })
    .toThrow(/not a usable macOS Mach-O/u)
})

it.each([
  ['header-only Mach-O', (bytes: Buffer) => bytes.subarray(0, 32), /not a usable macOS Mach-O/u],
  ['big-endian Mach-O header', (bytes: Buffer) => { bytes.writeUInt32BE(0xfeedfacf); return bytes }, /not a supported macOS Mach-O/u],
  ['oversized load command', (bytes: Buffer) => { bytes.writeUInt32LE(0x10000, 36); return bytes }, /load-command boundary/u],
  ['missing entry command', (bytes: Buffer) => { bytes.writeUInt32LE(0xd8, 184); return bytes }, /exactly one Mach-O entry/u],
  ['entry outside the text segment', (bytes: Buffer) => { bytes.writeBigUInt64LE(0x800n, 192); return bytes }, /usable Mach-O entry/u],
  ['entry in headers without a code section', (bytes: Buffer) => {
    bytes.writeUInt32LE(72, 36)
    bytes.writeUInt32LE(96, 20)
    bytes.writeUInt32LE(0, 96)
    bytes.writeUInt32LE(0x80000028, 104)
    bytes.writeUInt32LE(24, 108)
    bytes.writeBigUInt64LE(0n, 112)
    return bytes
  }, /usable Mach-O entry/u],
  ['entry in a non-code section', (bytes: Buffer) => { bytes.writeUInt32LE(0, 168); return bytes }, /usable Mach-O entry/u],
  ['non-executable text segment', (bytes: Buffer) => { bytes.writeUInt32LE(1, 92); return bytes }, /usable Mach-O entry/u],
  ['section outside its segment', (bytes: Buffer) => { bytes.writeBigUInt64LE(0x2000n, 144); return bytes }, /Mach-O section range/u],
  ['section address overflow', (bytes: Buffer) => { bytes.writeBigUInt64LE(0xffffffffffffffffn, 136); return bytes }, /Mach-O section range/u],
  ['section before its segment file range', (bytes: Buffer) => {
    bytes.writeBigUInt64LE(0x200n, 72)
    bytes.writeBigUInt64LE(0x200n, 80)
    bytes.writeBigUInt64LE(0x100n, 152)
    return bytes
  }, /Mach-O section range/u],
] as const)('rejects a macOS executable with %s', (_label, mutate, message) => {
  expect(() => { validateDesktopFingerprintExecutable(mutate(executableFixture('darwin', 'x64')), 'fixture', 'darwin', 'x64') })
    .toThrow(message)
})

it('accepts thin and universal macOS binaries for both supported architectures', () => {
  expect(() => { validateDesktopFingerprintExecutable(executableFixture('darwin', 'x64'), 'fixture', 'darwin', 'x64') }).not.toThrow()
  expect(() => { validateDesktopFingerprintExecutable(executableFixture('darwin', 'arm64'), 'fixture', 'darwin', 'arm64') }).not.toThrow()
  expect(() => { validateDesktopFingerprintExecutable(universalFixture(), 'fixture', 'darwin', 'x64') }).not.toThrow()
  expect(() => { validateDesktopFingerprintExecutable(universalFixture(), 'fixture', 'darwin', 'arm64') }).not.toThrow()
})

it('validates macOS code structure independently of an entry command', () => {
  expect(() => { validateDesktopFingerprintMachOCode(machOCodeFixture(), 'framework', 'x64') }).not.toThrow()
  expect(() => { validateDesktopFingerprintMachOCode(Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), 'resource.pak', 'x64') })
    .toThrow(/truncated Mach-O header/u)
  expect(() => { validateDesktopFingerprintMachOCode(executableFixture('darwin', 'arm64'), 'framework', 'x64') })
    .toThrow(/not a usable macOS Mach-O executable/u)
})

it('rejects a universal macOS binary whose slice header disagrees with its fat entry', () => {
  const universal = universalFixture()
  universal.writeUInt32LE(0x01000007, 4096 + executableFixture('darwin', 'x64').length + 4)
  expect(() => { validateDesktopFingerprintExecutable(universal, 'fixture', 'darwin', 'arm64') })
    .toThrow(/not a usable macOS Mach-O/u)
})

it('resolves LC_MAIN relative to the text segment file offset', () => {
  const bytes = executableFixture('darwin', 'x64')
  bytes.writeBigUInt64LE(0x100n, 72)
  bytes.writeBigUInt64LE(0x300n, 80)
  bytes.writeBigUInt64LE(0x300n, 152)
  bytes.writeBigUInt64LE(0x200n, 192)
  bytes[0x300] = 0xc3
  expect(() => { validateDesktopFingerprintExecutable(bytes, 'fixture', 'darwin', 'x64') }).not.toThrow()
})

it.each([
  ['x64', 4, 17, 16],
  ['arm64', 6, 33, 32],
] as const)('accepts a little-endian %s LC_UNIXTHREAD entry point', (_arch, flavor, count, register) => {
  const bytes = executableFixture('darwin', _arch)
  const commandSize = 16 + count * 4
  bytes.writeUInt32LE(152 + commandSize, 20)
  bytes.writeUInt32LE(5, 184)
  bytes.writeUInt32LE(commandSize, 188)
  bytes.writeUInt32LE(flavor, 192)
  bytes.writeUInt32LE(count, 196)
  const state = 200 + register * 4
  bytes.writeUInt32LE(0x00000200, state)
  bytes.writeUInt32LE(0x00000001, state + 4)
  expect(() => { validateDesktopFingerprintExecutable(bytes, 'fixture', 'darwin', _arch) }).not.toThrow()
})

it('rejects unsupported target platform and architecture combinations', () => {
  const windows = executableFixture('win32', 'x64')
  expect(() => { validateDesktopFingerprintExecutable(windows, 'fixture', 'win32', 'arm64') })
    .toThrow(/unsupported target platform or architecture/u)
})

it.each([
  ['client source tree', '../../../'],
  ['repository source tree', '../../../../'],
] as const)('rejects a kernel directory inside the %s', async (_label, relativeUrl) => {
  await expect(readDesktopFingerprintKernelInput(environment(fileURLToPath(new URL(relativeUrl, import.meta.url))), 'win32', 'x64'))
    .rejects.toThrow(/outside the source repository/u)
})

it.skipIf(process.platform === 'win32')('rejects a repository path that aliases an external kernel', async () => {
  const input = await fixture()
  const clientRoot = fileURLToPath(new URL('../../../', import.meta.url))
  const buildRoot = join(clientRoot, '.desktop-build')
  await mkdir(buildRoot, { recursive: true })
  const aliasRoot = await mkdtemp(join(buildRoot, 'kernel-input-'))
  roots.push(aliasRoot)
  const alias = join(aliasRoot, 'external-kernel')
  await symlink(input.source, alias, 'dir')
  await expect(readDesktopFingerprintKernelInput(environment(alias), 'win32', 'x64'))
    .rejects.toThrow(/outside the source repository/u)
})

it.each([undefined, '', 'relative/kernel'])('rejects a missing or non-absolute kernel input (%s)', async (source) => {
  await expect(readDesktopFingerprintKernelInput(environment(source), 'win32', 'x64')).rejects.toThrow(/absolute|external/u)
})

it('rejects the wrong platform executable and an executable without a version identity', async () => {
  const input = await fixture('win32')
  await expect(readDesktopFingerprintKernelInput(environment(input.source), 'darwin', 'x64')).rejects.toThrow(/macOS executable/u)
  const unversioned = join(input.root, 'unversioned')
  await cp(input.source, unversioned, { recursive: true })
  await expect(readDesktopFingerprintKernelInput(environment(unversioned), 'win32', 'x64')).rejects.toThrow(/four-part directory name/u)
})

it('uses an adjacent nested manifest to identify the Chromium version', async () => {
  const input = await fixture()
  const nested = join(input.root, 'nested')
  await mkdir(join(nested, 'bin'), { recursive: true })
  await cp(input.source, join(nested, 'bin'), { recursive: true })
  await writeFile(join(nested, 'bin', `${VERSION}.manifest`), '<manifest fixture />')
  expect(await readDesktopFingerprintKernelInput(environment(nested), 'win32', 'x64')).toMatchObject({
    version: VERSION, executable: `bin/${input.executable}`,
  })
})

it.each(['missing', 'empty'] as const)('rejects a %s upstream license before staging', async (state) => {
  const input = await fixture()
  const license = join(input.source, DESKTOP_FINGERPRINT_KERNEL_LICENSE)
  if (state === 'missing') await rm(license)
  else await writeFile(license, '')
  await expect(prepareDesktopFingerprintKernel(environment(input.source), 'win32', 'x64', input.destination))
    .rejects.toThrow(state === 'missing' ? /exactly one nonempty/u : /is empty/u)
})

it('rejects multiple executable candidates instead of choosing an arbitrary kernel', async () => {
  const input = await fixture()
  await writeFile(join(input.source, 'chromium.exe'), 'second executable')
  await expect(readDesktopFingerprintKernelInput(environment(input.source), 'win32', 'x64')).rejects.toThrow(/exactly one Windows executable/u)
})

it('rejects overlapping source and staging directories', async () => {
  const input = await fixture()
  await expect(prepareDesktopFingerprintKernel(environment(input.source), 'win32', 'x64', join(input.source, 'staged')))
    .rejects.toThrow(/must not overlap/u)
})

it.skipIf(process.platform === 'win32')('detects a packaged symlink retarget even when file bytes are unchanged', async () => {
  const input = await fixture()
  await writeFile(join(input.source, 'first.txt'), 'same bytes')
  await writeFile(join(input.source, 'second.txt'), 'same bytes')
  await symlink('first.txt', join(input.source, 'selected.txt'))
  await prepareDesktopFingerprintKernel(environment(input.source), 'win32', 'x64', input.destination)
  const resources = join(input.root, 'installed', 'resources')
  const packaged = join(resources, 'kernels')
  await cp(input.destination, packaged, { recursive: true })
  await rm(join(packaged, VERSION, 'selected.txt'))
  await symlink('second.txt', join(packaged, VERSION, 'selected.txt'))
  await expect(verifyPackagedDesktopFingerprintKernel(resources, 'win32', 'x64', input.destination))
    .rejects.toThrow(/differs from the validated input/u)
})

it.skipIf(process.platform === 'win32')('rejects a symlink that escapes the supplied kernel directory', async () => {
  const input = await fixture()
  await writeFile(join(input.root, 'outside.txt'), 'outside')
  await symlink(join(input.root, 'outside.txt'), join(input.source, 'outside-link.txt'))
  await expect(readDesktopFingerprintKernelInput(environment(input.source), 'win32', 'x64'))
    .rejects.toThrow(/inside the kernel directory/u)
})

it.skipIf(process.platform === 'win32')('rejects absolute input symlinks even when they point inside the kernel', async () => {
  const input = await fixture()
  const target = join(input.source, 'resources', 'resources.pak')
  await symlink(target, join(input.source, 'selected.pak'))
  await expect(readDesktopFingerprintKernelInput(environment(input.source), 'win32', 'x64'))
    .rejects.toThrow(/relative target/u)
})

it.skipIf(process.platform === 'win32')('rejects an intermediate symlink that makes a lexical parent escape the kernel', async () => {
  const input = await fixture()
  const outside = join(input.root, 'outside')
  await mkdir(join(outside, 'nested'), { recursive: true })
  await writeFile(join(outside, 'outside.txt'), 'outside')
  await writeFile(join(input.source, 'outside.txt'), 'lexical decoy')
  await symlink(join(outside, 'nested'), join(input.source, 'z-redirect'), 'dir')
  await symlink('z-redirect/../outside.txt', join(input.source, 'a-escape'))
  await expect(readDesktopFingerprintKernelInput(environment(input.source), 'win32', 'x64'))
    .rejects.toThrow(/must resolve to an existing path inside the kernel directory/u)
})

it.skipIf(process.platform === 'win32')('rejects a symbolic-link kernel input root', async () => {
  const input = await fixture()
  const alias = join(input.root, 'kernel-input-link')
  await symlink(input.source, alias, 'dir')
  await expect(readDesktopFingerprintKernelInput(environment(alias), 'win32', 'x64'))
    .rejects.toThrow(/real directory, not a symbolic link/u)
})

it.skipIf(process.platform === 'win32')('does not replace a symbolic-link staging target or delete its contents', async () => {
  const input = await fixture()
  const unrelated = join(input.root, 'unrelated')
  await mkdir(unrelated)
  await writeFile(join(unrelated, 'sentinel.txt'), 'preserve me')
  await mkdir(dirname(input.destination), { recursive: true })
  await symlink(unrelated, input.destination, 'dir')
  await expect(prepareDesktopFingerprintKernel(environment(input.source), 'win32', 'x64', input.destination))
    .rejects.toThrow(/symbolic link or junction/u)
  expect(await readFile(join(unrelated, 'sentinel.txt'), 'utf8')).toBe('preserve me')
  expect(await readlink(input.destination)).toBe(unrelated)
})

it.skipIf(process.platform === 'win32')('rejects an ancestor kernel staging link without deleting the external target', async () => {
  const input = await fixture()
  const victim = join(input.root, 'victim')
  const alias = join(input.root, 'staging-parent-link')
  await mkdir(join(victim, 'kernels'), { recursive: true })
  await writeFile(join(victim, 'kernels', 'sentinel.txt'), 'preserve me')
  await symlink(victim, alias, 'dir')
  await expect(prepareDesktopFingerprintKernel(environment(input.source), 'win32', 'x64', join(alias, 'kernels')))
    .rejects.toThrow(/symbolic link or junction/u)
  expect(await readFile(join(victim, 'kernels', 'sentinel.txt'), 'utf8')).toBe('preserve me')
  expect(await readlink(alias)).toBe(victim)
})

it.skipIf(process.platform === 'win32')('rejects a broken symbolic link in the staging path', async () => {
  const input = await fixture()
  const brokenParent = join(input.root, 'broken-parent')
  await symlink(join(input.root, 'missing-parent'), brokenParent, 'dir')
  await expect(prepareDesktopFingerprintKernel(environment(input.source), 'win32', 'x64', join(brokenParent, 'kernels')))
    .rejects.toThrow(/symbolic link or junction/u)
  expect(await readlink(brokenParent)).toBe(join(input.root, 'missing-parent'))
})

it.skipIf(process.platform !== 'win32')('rejects a junction used as the kernel input root', async () => {
  const input = await fixture()
  const alias = join(input.root, 'kernel-input-junction')
  await symlink(input.source, alias, 'junction')
  await expect(readDesktopFingerprintKernelInput(environment(alias), 'win32', 'x64'))
    .rejects.toThrow(/real directory, not a symbolic link/u)
  expect(await readFile(join(input.source, input.executable))).toEqual(executableFixture('win32', 'x64'))
})

it.skipIf(process.platform !== 'win32')('rejects an ancestor staging junction without deleting the external target', async () => {
  const input = await fixture()
  const victim = join(input.root, 'victim')
  const alias = join(input.root, 'staging-parent-junction')
  await mkdir(join(victim, 'kernels'), { recursive: true })
  await writeFile(join(victim, 'kernels', 'sentinel.txt'), 'preserve me')
  await symlink(victim, alias, 'junction')
  await expect(prepareDesktopFingerprintKernel(environment(input.source), 'win32', 'x64', join(alias, 'kernels')))
    .rejects.toThrow(/symbolic link or junction/u)
  expect(await readFile(join(victim, 'kernels', 'sentinel.txt'), 'utf8')).toBe('preserve me')
})

it.each(['missing-executable', 'missing-license', 'changed-runtime'] as const)('rejects packaged output with %s', async (state) => {
  const input = await fixture()
  await prepareDesktopFingerprintKernel(environment(input.source), 'win32', 'x64', input.destination)
  const resources = join(input.root, 'installed', 'resources')
  const packaged = join(resources, 'kernels')
  await cp(input.destination, packaged, { recursive: true })
  if (state === 'missing-executable') await rm(join(packaged, VERSION, input.executable))
  if (state === 'missing-license') await rm(join(packaged, VERSION, DESKTOP_FINGERPRINT_KERNEL_LICENSE))
  if (state === 'changed-runtime') await writeFile(join(packaged, VERSION, 'chrome.dll'), 'changed runtime')
  await expect(verifyPackagedDesktopFingerprintKernel(resources, 'win32', 'x64', input.destination)).rejects.toThrow(
    state === 'changed-runtime' ? /differs from the validated staging/u : /executable|LICENSE/u,
  )
})

async function signedFixture(platform: 'win32' | 'darwin' = 'win32') {
  const input = await fixture(platform)
  await prepareDesktopFingerprintKernel(environment(input.source), platform, 'x64', input.destination)
  const resources = join(input.root, 'installed', 'resources')
  const packaged = join(resources, 'kernels')
  await cp(input.destination, packaged, { recursive: true })
  return { input, resources, packaged, version: join(packaged, VERSION) }
}

async function signedCodeIdentity(path: string, appRelativePath = path) {
  const digest = createHash('sha256').update(await readFile(path)).digest('hex')
  return new Map([[appRelativePath, digest]])
}

it('accepts a changed main executable after signing and returns the final signed identity', async () => {
  const f = await signedFixture()
  const path = join(f.version, f.input.executable)
  const bytes = await readFile(path)
  bytes[bytes.length - 1]! ^= 0xff
  await writeFile(path, bytes)
  const before = await readDesktopFingerprintKernelInput(environment(f.input.source), 'win32', 'x64')
  const signedPath = `resources/kernels/${VERSION}/${f.input.executable}`
  const signed = await verifySignedPackagedDesktopFingerprintKernel(
    f.resources, 'win32', 'x64', f.input.destination, await signedCodeIdentity(path, signedPath),
  )
  expect(signed.executableSha256).not.toBe(before.executableSha256)
  expect(signed.executableSha256).toMatch(/^[a-f0-9]{64}$/u)
  expect(signed.treeSha256).toMatch(/^[a-f0-9]{64}$/u)
  const sidecar = JSON.parse(await readFile(join(f.packaged, 'AWBOTDSH_KERNEL.json'), 'utf8')) as { executableSha256: string }
  expect(sidecar.executableSha256).not.toBe(signed.executableSha256)
})

it('rejects a changed main executable when its signature was not verified', async () => {
  const f = await signedFixture()
  const path = join(f.version, f.input.executable)
  const bytes = await readFile(path)
  bytes[bytes.length - 1]! ^= 0xff
  await writeFile(path, bytes)
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination))
    .rejects.toThrow(/outside verified Windows code signatures/u)
})

it('rejects a signed Windows path when its exact SHA-256 differs', async () => {
  const f = await signedFixture()
  const path = join(f.version, f.input.executable)
  const bytes = await readFile(path)
  bytes[bytes.length - 1]! ^= 0xff
  await writeFile(path, bytes)
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination,
    new Map([[`resources/kernels/${VERSION}/${f.input.executable}`, '0'.repeat(64)]])))
    .rejects.toThrow(/outside verified Windows code signatures/u)
})

it('rejects a second valid PE replacement with the previously approved digest', async () => {
  const f = await signedFixture()
  const path = join(f.version, 'chrome.dll')
  await writeFile(path, executableFixture('win32', 'x64'))
  const signedPath = `resources/kernels/${VERSION}/chrome.dll`
  const approved = await signedCodeIdentity(path, signedPath)
  await writeFile(path, executableFixture('win32', 'x64'))
  const replacement = await readFile(path)
  replacement[replacement.length - 1]! ^= 0xff
  await writeFile(path, replacement)
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination, approved))
    .rejects.toThrow(/outside verified Windows code signatures/u)
})

it('accepts a backslash-form app-relative Windows signing path', async () => {
  const f = await signedFixture()
  const path = join(f.version, f.input.executable)
  const bytes = await readFile(path)
  bytes[bytes.length - 1]! ^= 0xff
  await writeFile(path, bytes)
  const signedPath = `resources\\kernels\\${VERSION}\\${f.input.executable}`
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination,
    await signedCodeIdentity(path, signedPath))).resolves.toMatchObject({ version: VERSION })
})

it('rejects staging changes instead of adopting them as the trusted baseline', async () => {
  const f = await signedFixture()
  await writeFile(join(f.input.destination, VERSION, 'selected.txt'), 'changed after input validation')
  await expect(verifyPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination))
    .rejects.toThrow(/validated staging/u)
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination))
    .rejects.toThrow(/validated staging/u)
})

it('allows a nested Windows PE change only when its exact bytes were signature-verified', async () => {
  const f = await signedFixture()
  const path = join(f.version, 'chrome.dll')
  await writeFile(path, executableFixture('win32', 'x64'))
  const signedPath = `resources/kernels/${VERSION}/chrome.dll`
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination, new Map()))
    .rejects.toThrow(/outside verified Windows code signatures/u)
  const signed = await verifySignedPackagedDesktopFingerprintKernel(
    f.resources, 'win32', 'x64', f.input.destination, await signedCodeIdentity(path, signedPath),
  )
  expect(signed.treeSha256).toMatch(/^[a-f0-9]{64}$/u)
})

it('rejects changed non-code resources even when a signing path is supplied', async () => {
  const f = await signedFixture()
  const path = join(f.version, 'resources', 'resources.pak')
  await writeFile(path, 'changed resource')
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination,
    await signedCodeIdentity(path, `resources/kernels/${VERSION}/resources/resources.pak`)))
    .rejects.toThrow(/outside verified Windows code signatures/u)
})

it('rejects a changed packaged identity sidecar after signing', async () => {
  const f = await signedFixture()
  const path = join(f.packaged, 'AWBOTDSH_KERNEL.json')
  const sidecar = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
  sidecar.version = '149.0.0.0'
  await writeFile(path, JSON.stringify(sidecar))
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination))
    .rejects.toThrow(/AWBOTDSH_KERNEL.json.version/u)
})

it('rejects added or removed kernel files after signing', async () => {
  const f = await signedFixture()
  await writeFile(join(f.version, 'added.txt'), 'not approved')
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination))
    .rejects.toThrow(/signed packaged kernel tree differs/u)
  await rm(join(f.version, 'added.txt'))
  await rm(join(f.version, 'resources', 'resources.pak'))
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'win32', 'x64', f.input.destination))
    .rejects.toThrow(/signed packaged kernel tree differs/u)
})

function machOCodeFixture(): Buffer {
  const bytes = executableFixture('darwin', 'x64')
  bytes.writeUInt32LE(6, 12)
  bytes.writeUInt32LE(1, 16)
  bytes.writeUInt32LE(152, 20)
  bytes.fill(0, 184)
  return bytes
}

it.skipIf(process.platform === 'win32')('allows changed macOS Mach-O code only with release signature verification', async () => {
  const f = await signedFixture('darwin')
  const path = join(f.version, 'Chromium Framework')
  const bytes = machOCodeFixture()
  await writeFile(path, bytes)
  const verified: Array<{ path: string; sha256: string; bytes: Buffer }> = []
  const verifier = async (input: { path: string; sha256: string; bytes: Buffer }) => {
    expect(input.path).toBe(path)
    expect(input.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
    expect(input.bytes).toEqual(bytes)
    verified.push(input)
  }
  const signed = await verifySignedPackagedDesktopFingerprintKernel(
    f.resources, 'darwin', 'x64', f.input.destination, undefined, verifier,
  )
  expect(signed.treeSha256).toMatch(/^[a-f0-9]{64}$/u)
  expect(verified).toHaveLength(1)
  await writeFile(join(f.version, 'resources', 'resources.pak'), 'changed resource')
  await expect(verifySignedPackagedDesktopFingerprintKernel(
    f.resources, 'darwin', 'x64', f.input.destination, undefined, verifier,
  )).rejects.toThrow(/outside macOS code signatures/u)
  expect(verified).toHaveLength(1)
})

it.skipIf(process.platform === 'win32')('rejects a macOS resource that contains only Mach-O magic even with a verifier', async () => {
  const f = await signedFixture('darwin')
  const header = Buffer.from([0xcf, 0xfa, 0xed, 0xfe])
  await writeFile(join(f.version, 'resources', 'resources.pak'), header)
  const verifier = async () => {}
  await expect(verifySignedPackagedDesktopFingerprintKernel(
    f.resources, 'darwin', 'x64', f.input.destination, undefined, verifier,
  )).rejects.toThrow(/truncated Mach-O header/u)
})

it.skipIf(process.platform === 'win32')('requires a release signature verifier for changed macOS code', async () => {
  const f = await signedFixture('darwin')
  await writeFile(join(f.version, 'Chromium Framework'), machOCodeFixture())
  await expect(verifySignedPackagedDesktopFingerprintKernel(f.resources, 'darwin', 'x64', f.input.destination))
    .rejects.toThrow(/requires release signature verification/u)
})

it.skipIf(process.platform === 'win32')('propagates macOS release signature verification failure', async () => {
  const f = await signedFixture('darwin')
  await writeFile(join(f.version, 'Chromium Framework'), machOCodeFixture())
  await expect(verifySignedPackagedDesktopFingerprintKernel(
    f.resources, 'darwin', 'x64', f.input.destination, undefined, async () => { throw new Error('signature rejected') },
  )).rejects.toThrow('signature rejected')
})

it.skipIf(process.platform === 'win32')('rejects macOS code replaced during release signature verification', async () => {
  const f = await signedFixture('darwin')
  const path = join(f.version, 'Chromium Framework')
  await writeFile(path, machOCodeFixture())
  await expect(verifySignedPackagedDesktopFingerprintKernel(
    f.resources, 'darwin', 'x64', f.input.destination, undefined, async () => {
      await writeFile(path, Buffer.concat([machOCodeFixture(), Buffer.from('replacement')]))
    },
  )).rejects.toThrow(/changed during signature verification/u)
})

it('maps target-owned kernel staging into resources unconditionally', () => {
  const config = createElectronBuilderConfig({
    DSH_DESKTOP_APP_ID: 'com.example.kernel',
    DSH_DESKTOP_UNSIGNED: '1',
    DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'https://policy.example.com',
    DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: JSON.stringify({ allowedAuthOrigins: ['https://login.example.com'] }),
    DOWNLOAD_TEST_ORIGIN: 'https://updates.example.com',
    DOWNLOAD_TEST_RELEASE_ID: '0123456789abcdef0123456789abcdef',
  }, 'win32', 'x64')
  const resources: readonly { to: string; from: string }[] = config.extraResources ?? []
  const kernelResource = resources.find(resource => resource.to === 'kernels')
  expect(kernelResource?.from).toContain(join('.desktop-build', 'targets', 'win-x64', 'kernels'))
})

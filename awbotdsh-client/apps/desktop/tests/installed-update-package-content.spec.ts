import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import type { WriteStream } from 'node:fs'
import { finished } from 'node:stream/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInstalledUpdateRun } from '../scripts/installed-update-qualification.ts'
import { prepareInstalledUpdateBootstrap } from '../scripts/prepare-installed-update-bootstrap.ts'
import { prepareInstalledUpdateApplication } from '../scripts/prepare-installed-update-application.ts'
import { verifyInstalledUpdatePackageContent } from '../scripts/installed-update-package-content.ts'
import { readDesktopRuntime, writeDesktopRuntime } from '../src/runtime-tree.ts'
import { runtimeFixture } from './runtime-fixture.ts'
import { validateInstalledUpdateArchivePaths, verifyInstalledUpdatePackage } from '../scripts/verify-installed-update-package.ts'
import { inspectDesktopFingerprintKernel } from '../scripts/desktop-fingerprint-kernel.mjs'

type ArchiveExecute = (tool: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<{
  stdout: string
  stderr: string
}>
const external = vi.hoisted(() => ({ archive: vi.fn<ArchiveExecute>(), signature: vi.fn() }))
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>()
  const { promisify } = await import('node:util')
  return { ...actual, execFile: Object.assign(vi.fn(), { [promisify.custom]: external.archive }) }
})
vi.mock('../scripts/installed-update-signature.mjs', async original => ({
  ...await original<typeof import('../scripts/installed-update-signature.mjs')>(), verifyInstalledUpdateSignature: external.signature,
}))
vi.mock('../scripts/windows-sign.mjs', () => ({ resolveWindowsUpdatePublisher: () => 'CN=Fixture,O=Fixture,C=CN' }))
afterEach(() => { external.archive.mockReset(); external.signature.mockReset(); vi.restoreAllMocks() })

const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('app-builder-lib/package.json'))
const { createPackageWithOptions, uncache } = builderRequire('@electron/asar') as {
  createPackageWithOptions: (source: string, destination: string, options: { unpack: string }) => Promise<WriteStream>
  uncache: (archive: string) => boolean
}
const versions = ['0.1.6-nightly.20260914.1', '0.1.6-nightly.20260914.2'] as const
const publisher = 'CN=Fixture,O=Fixture,C=CN'
const kernelVersion = '150.0.7871.186'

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

async function fixture(body: (context: {
  manifest: string
  payload: string
  source: string
  version: string
  seal: () => Promise<void>
  resealRuntime: () => Promise<void>
  kernelsRoot: string
  kernelExecutable: string
  fingerprintKernel: { version: string; executableSha256: string; licenseSha256: string; treeSha256: string }
}) => Promise<void>, version: string = versions[0]): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-package-content-'))
  const archive = join(root, 'payload/resources/app.asar')
  try {
    const run = await createInstalledUpdateRun(root, versions, { version: '0.1.5-rc.2', commit: 'a'.repeat(40), dirtyFiles: [] })
    const manifest = join(run.root, 'run.json')
    await prepareInstalledUpdateBootstrap(manifest)
    const source = join(root, 'source')
    await mkdir(join(source, 'lib'), { recursive: true })
    await mkdir(join(source, 'lib/welcome'), { recursive: true })
    await writeFile(join(source, 'lib/welcome/design-platform.css'), 'body { --fixture-token: white; }\n')
    await mkdir(join(source, 'renderer'))
    for (const name of ['main.js', 'preload-app.cjs', 'preload-mandatory.cjs', 'preload-update-dialog.cjs']) {
      await writeFile(join(source, 'lib', name), '// inert fixture\n')
    }
    await writeFile(join(source, 'renderer/index.html'), '<p>test</p>')
    await prepareInstalledUpdateApplication(manifest, source)
    await cp(join(run.root, 'application/files'), source, { recursive: true })
    await writeFile(join(source, 'package.json'), JSON.stringify({ name: `dsh-update-test-${run.id}`, version,
      dshDesktopAppId: run.appId, main: 'qualification-bootstrap.mjs', type: 'module',
      dshMandatoryUpdatePolicy: { origin: 'https://policy.example.com', allowedPageOrigins: ['https://policy.example.com'],
        authentication: 'feishu-test', allowedAuthOrigins: ['https://login.example.com'] } }))
    for (const name of ['electron-updater', 'semver']) {
      await mkdir(join(source, 'node_modules', name), { recursive: true })
      await cp(require.resolve(`${name}/package.json`), join(source, 'node_modules', name, 'package.json'))
    }
    const dsh = join(run.root, version, 'dsh')
    const descriptor = runtimeFixture(dsh, version)
    await writeFile(join(dsh, 'tool.exe'), 'inert executable fixture')
    const reseal = (directory: string): void => {
      writeDesktopRuntime(directory, descriptor.release, descriptor.sharedPackages.map(entry => entry.name), { platform: 'win32', arch: 'x64' })
    }
    reseal(dsh)
    await cp(dsh, join(source, 'dsh'), { recursive: true })
    const payload = join(root, 'payload')
    await mkdir(join(payload, 'resources'), { recursive: true })
    await writeFile(join(payload, `${run.productName}.exe`), 'inert application executable fixture')
    const kernelsRoot = join(payload, 'resources/kernels')
    const kernelDirectory = join(kernelsRoot, kernelVersion)
    await mkdir(kernelDirectory, { recursive: true })
    const executableBytes = executableFixture()
    await writeFile(join(kernelDirectory, 'chrome.exe'), executableBytes)
    await writeFile(join(kernelDirectory, 'LICENSE.ungoogled-chromium.txt'), 'upstream license fixture')
    await writeFile(join(kernelsRoot, 'README.md'), 'bundled kernel fixture')
    const executableSha256 = createHash('sha256').update(executableBytes).digest('hex')
    const licenseSha256 = createHash('sha256').update('upstream license fixture').digest('hex')
    await writeFile(join(kernelsRoot, 'AWBOTDSH_KERNEL.json'), JSON.stringify({ schemaVersion: 1,
      version: kernelVersion, executable: `${kernelVersion}/chrome.exe`, executableSha256,
      license: `${kernelVersion}/LICENSE.ungoogled-chromium.txt`, licenseSha256 }))
    const kernel = await inspectDesktopFingerprintKernel(kernelsRoot, 'win32', 'x64', true)
    const fingerprintKernel = { version: kernel.version, executableSha256: kernel.executableSha256,
      licenseSha256: kernel.licenseSha256, treeSha256: kernel.treeSha256 }
    await writeFile(join(run.root, version, 'fingerprint-kernel-evidence.json'), JSON.stringify(fingerprintKernel))
    const kernelExecutable = join(kernelDirectory, 'chrome.exe')
    await writeFile(join(payload, 'resources/app-update.yml'), JSON.stringify({ provider: 'generic', channel: 'nightly',
      url: `${run.origin}/${run.feedKey.slice(0, -'nightly.yml'.length)}`, publisherName: [publisher],
      updaterCacheDirName: `dsh-update-test-${run.id}-updater` }))
    const seal = async () => {
      // ASAR 3 returns the output stream after end(), before its writes finish.
      const output = await createPackageWithOptions(source, archive, { unpack: '**/*.exe' })
      await finished(output, { cleanup: true })
      uncache(archive)
    }
    await seal()
    await body({ manifest, source, payload, version, seal, kernelsRoot, kernelExecutable, fingerprintKernel,
      resealRuntime: async () => {
        reseal(join(source, 'dsh'))
        await seal()
      } })
  } finally {
    uncache(archive)
    await rm(root, { recursive: true, force: true })
  }
}

describe('installed update archive contents', () => {
  it.each(versions)('reads real ASAR and runtime inventories for %s without claiming installation', async (version) => {
    await fixture(async ({ manifest, payload }) => {
      expect(await verifyInstalledUpdatePackageContent(manifest, version, payload, publisher)).toMatchObject({
        version, applicationFiles: 8, dependenciesFrozen: false, installed: false,
        resignedExecutables: [join(payload, 'resources/app.asar.unpacked/dsh/tool.exe')],
      })
    }, version)
  })

  it.each(['name', 'version', 'dshDesktopAppId', 'main', 'type', 'dshMandatoryUpdatePolicy'])(
    'rejects mismatched packaged %s', async (field) => {
      await fixture(async ({ manifest, source, payload, version, seal }) => {
        const path = join(source, 'package.json')
        const data = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
        data[field] = 'wrong'
        await writeFile(path, JSON.stringify(data))
        await seal()
        await expect(verifyInstalledUpdatePackageContent(manifest, version, payload, publisher))
          .rejects.toThrow(field === 'dshMandatoryUpdatePolicy' ? 'desktop policy' : 'identity')
      })
    })

  it.each(['changed', 'missing', 'additional', 'credential-file'])(
    'rejects %s application content from the archive', async (failure) => {
      await fixture(async ({ manifest, source, payload, version, seal }) => {
        if (failure === 'missing') await rm(join(source, 'lib/main.js'))
        else await writeFile(join(source, failure === 'changed' ? 'lib/main.js'
          : failure === 'additional' ? 'renderer/unrecorded.js' : '.env.windows'), 'inert unexpected bytes')
        await seal()
        await expect(verifyInstalledUpdatePackageContent(manifest, version, payload, publisher)).rejects.toThrow()
      })
    })

  it.each(['url', 'channel', 'provider', 'updaterCacheDirName', 'publisherName'])(
    'rejects mismatched packaged update %s', async (field) => {
      await fixture(async ({ manifest, payload, version }) => {
        const path = join(payload, 'resources/app-update.yml')
        const data = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
        data[field] = field === 'publisherName' ? [publisher, 'CN=Other'] : 'wrong'
        await writeFile(path, JSON.stringify(data))
        await expect(verifyInstalledUpdatePackageContent(manifest, version, payload, publisher)).rejects.toThrow('packaged feed')
      })
    })

  it('rejects an updater package whose version differs from the verifier', async () => {
    await fixture(async ({ manifest, source, payload, version, seal }) => {
      await writeFile(join(source, 'node_modules/electron-updater/package.json'), '{"name":"electron-updater","version":"0.0.0"}')
      await seal()
      await expect(verifyInstalledUpdatePackageContent(manifest, version, payload, publisher)).rejects.toThrow('updater dependency')
    })
  })

  it('accepts only the builder transformation of runtime dependency manifests', async () => {
    await fixture(async ({ manifest, source, payload, version, seal }) => {
      const preparedRoot = join(dirname(manifest), version, 'dsh')
      const packagePath = 'node_modules/@deepseek-ai/dsh/package.json'
      const preparedPath = join(preparedRoot, packagePath)
      const data = JSON.parse(await readFile(preparedPath, 'utf8')) as Record<string, unknown>
      data.scripts = { test: 'inert' }
      data.bugs = { url: 'https://example.com/issues' }
      await writeFile(preparedPath, JSON.stringify(data))
      const descriptor = readDesktopRuntime(preparedRoot)
      writeDesktopRuntime(preparedRoot, descriptor.release, descriptor.sharedPackages.map(entry => entry.name),
        { platform: 'win32', arch: 'x64' })
      await cp(join(preparedRoot, 'desktop-runtime.json'), join(source, 'dsh/desktop-runtime.json'))
      const packagedPath = join(source, 'dsh', packagePath)
      const packaged = { ...data }
      delete packaged.scripts
      delete packaged.bugs
      await writeFile(packagedPath, JSON.stringify(packaged, null, 2))
      await seal()
      await expect(verifyInstalledUpdatePackageContent(manifest, version, payload, publisher)).resolves.toMatchObject({ version })
      packaged.version = '0.0.0'
      await writeFile(packagedPath, JSON.stringify(packaged, null, 2))
      await seal()
      await expect(verifyInstalledUpdatePackageContent(manifest, version, payload, publisher)).rejects.toThrow('runtime bytes differ')
    })
  })

  it.each(['unsealed', 'resealed-change', 'resealed-addition'])(
    'rejects %s runtime content even when metadata is regenerated', async (failure) => {
      await fixture(async ({ manifest, source, payload, version, seal, resealRuntime }) => {
        await writeFile(join(source, 'dsh', failure === 'resealed-addition' ? 'extra.js' : 'package.json'), '{}')
        if (failure !== 'unsealed') await resealRuntime()
        else await seal()
        await expect(verifyInstalledUpdatePackageContent(manifest, version, payload, publisher)).rejects.toThrow()
      })
    })

  it.each(['missing-kernel', 'missing-evidence', 'changed-kernel', 'extra-version', 'changed-evidence'] as const)(
    'rejects %s in the final payload kernel evidence chain', async (failure) => {
      await fixture(async ({ manifest, payload, version, kernelsRoot, kernelExecutable, fingerprintKernel }) => {
        const evidencePath = join(manifest, '..', version, 'fingerprint-kernel-evidence.json')
        if (failure === 'missing-kernel') await rm(kernelsRoot, { recursive: true })
        if (failure === 'missing-evidence') await rm(evidencePath)
        if (failure === 'changed-kernel') await writeFile(kernelExecutable, Buffer.from([0]), { flag: 'a' })
        if (failure === 'extra-version') await mkdir(join(kernelsRoot, '151.0.0.1'))
        if (failure === 'changed-evidence') await writeFile(evidencePath, JSON.stringify({ ...fingerprintKernel, treeSha256: '0'.repeat(64) }))
        await expect(verifyInstalledUpdatePackageContent(manifest, version, payload, publisher)).rejects.toThrow()
      })
    })

  it('identifies changed executable resources for separate signature verification', async () => {
    await fixture(async ({ manifest, source, payload, version, resealRuntime }) => {
      const executable = join(payload, 'resources/app.asar.unpacked/dsh/tool.exe')
      await writeFile(join(source, 'dsh/tool.exe'), 'inert changed executable, not a signature')
      await resealRuntime()
      expect((await verifyInstalledUpdatePackageContent(manifest, version, payload, publisher)).resignedExecutables).toEqual([executable])
    })
  })
})

describe('installed update verification records', () => {
  it('accepts relative Windows archive entries', () => {
    expect(validateInstalledUpdateArchivePaths('Path = resources\r\nFolder = +\r\n\r\nPath = resources\\app.asar\r\nFolder = -\r\n')).toBe(2)
  })

  it.each(['../escape', '/absolute', 'C:\\absolute', 'file:stream', 'a//b', 'a/./b', 'a/../b', 'CON', 'NUL.txt',
    'name.', 'name ', 'a\\..\\b', 'a\u0000b', 'a?b'])(
    'rejects unsafe extraction path %j', (path) => {
      expect(() => validateInstalledUpdateArchivePaths(`Path = ${path}\n`)).toThrow('unsafe path')
    })

  it.each(['', 'Path = a\nPath = A\n', 'Path = a\nSymbolic Link = ../outside\n', 'Path = a\nHard Link = b\n'])(
    'rejects missing, duplicate, or link entries %j', (listing) => {
      expect(() => validateInstalledUpdateArchivePaths(listing)).toThrow()
    })

  it.each(['success', 'signature', 'kernel-signature', 'unsafe-path', 'extraction', 'content', 'changed-input'])(
    'retains %s evidence and stops later stages after failure', async (failure) => {
      await fixture(async ({ manifest, payload, version }) => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined)
        const root = join(manifest, '..')
        const output = join(root, version, 'installer')
        await mkdir(output)
        const name = `awbotdsh-${version}-win-x64.exe`
        const bytes = Buffer.from('inert installer fixture, never executed')
        const installer = join(output, name)
        await writeFile(installer, bytes)
        await writeFile(join(output, `${name}.blockmap`), 'inert blockmap')
        await writeFile(join(output, 'nightly.yml'), JSON.stringify({ version,
          files: [{ url: name, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('base64') }] }))
        const certificate = join(root, 'public.cer')
        const tool = join(root, 'reviewed-archive.exe')
        await writeFile(certificate, 'inert public certificate, parser substituted')
        await writeFile(tool, 'inert archive tool, process substituted')
        external.signature.mockImplementation(async (file: string) => ({ valid: true, timestamped: true,
          sha256: createHash('sha256').update(await readFile(file)).digest('hex') }))
        if (failure === 'signature') external.signature.mockRejectedValueOnce(new Error('fixture signature failure'))
        if (failure === 'kernel-signature') external.signature.mockResolvedValueOnce({ valid: true, timestamped: true })
          .mockResolvedValueOnce({ valid: true, timestamped: true }).mockRejectedValueOnce(new Error('fixture kernel signature failure'))
        external.archive.mockImplementation(async (command, args, options) => {
          expect(command).toBe(tool)
          expect(args.at(-1)).toBe(installer)
          expect(Object.keys(options.env).some(key => /KEY|SECRET|TOKEN|PASSWORD/iu.test(key))).toBe(false)
          if (args[0] === 'l') return { stdout: `Path = ${failure === 'unsafe-path' ? '../outside' : 'resources/app.asar'}\n`, stderr: '' }
          if (failure === 'extraction') throw new Error('fixture extraction failure')
          const target = args.find(arg => arg.startsWith('-o'))!.slice(2)
          expect(target).toBe(join(options.cwd, 'payload'))
          await cp(payload, target, { recursive: true })
          if (failure === 'content') await writeFile(join(target, 'resources/app-update.yml'), '{}')
          if (failure === 'changed-input') await writeFile(installer, 'modified installer')
          return { stdout: '', stderr: '' }
        })
        const operation = verifyInstalledUpdatePackage(manifest, version, certificate, tool)
        if (failure === 'success') await expect(operation).resolves.toMatch(/result\.json$/u)
        else await expect(operation).rejects.toThrow()
        const { readdir } = await import('node:fs/promises')
        const checks = await readdir(join(root, version, 'verification'))
        expect(checks).toHaveLength(1)
        const record = join(root, version, 'verification', checks[0]!)
        const result = JSON.parse(await readFile(join(record, 'result.json'), 'utf8')) as Record<string, unknown>
        expect(result).toMatchObject({ version, passed: failure === 'success', installerExecuted: false, published: false,
          manualChecks: ['installer-registration', 'startup', 'upgrade', 'data-retention'] })
        const stage = { success: 'complete', signature: 'installer-signature', 'kernel-signature': 'kernel-signature',
          'unsafe-path': 'archive-paths', extraction: 'extraction', content: 'payload-content', 'changed-input': 'unchanged-inputs' }[failure]
        expect(result.stage).toBe(stage)
        expect(external.archive).toHaveBeenCalledTimes(failure === 'signature' ? 0 : failure === 'unsafe-path' ? 1 : 2)
        expect(external.signature).toHaveBeenCalledTimes(failure === 'success' || failure === 'changed-input' ? 4
          : failure === 'kernel-signature' ? 3 : 1)
        expect(await readFile(join(record, 'events.jsonl'), 'utf8')).toContain(`"stage":"${stage}"`)
      })
    })
})

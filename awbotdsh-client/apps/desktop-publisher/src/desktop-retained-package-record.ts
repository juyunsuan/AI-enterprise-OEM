/** Verify a retained package completion record against its immutable build inventory. */
import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { desktopBuildRecordFilename } from './desktop-auto-update-environment.mjs'
import { validateDesktopFingerprintKernelEvidence } from './desktop-fingerprint-kernel-evidence.ts'
import type { DesktopFingerprintKernelEvidence } from './desktop-upload-types.ts'
import type { DesktopRetainedManifest } from './desktop-release-store.ts'

export interface VerifiedDesktopPackageInstaller {
  readonly filename: string
  readonly size: number
  readonly sha512: string
}

export interface VerifiedDesktopPackageRecord {
  readonly commit: string
  readonly dirty: boolean
  readonly fingerprintKernel: DesktopFingerprintKernelEvidence
  readonly installer?: VerifiedDesktopPackageInstaller
}

async function retainedFile(directory: string, manifest: DesktopRetainedManifest, name: string): Promise<Buffer> {
  if (name !== basename(name)) throw new Error('desktop retained package: invalid retained filename')
  const item = manifest.files.find(file => file.name === name)
  if (!item) throw new Error(`desktop retained package: manifest has no retained file ${name}`)
  const path = join(directory, name)
  const details = await lstat(path)
  if (!details.isFile() || details.isSymbolicLink()) throw new Error(`desktop retained package: ${name} must be a regular file`)
  if (details.size !== item.size) throw new Error(`desktop retained package: ${name} differs from manifest`)
  const contents = await readFile(path)
  if (contents.length !== item.size
    || createHash('sha512').update(contents).digest('base64') !== item.sha512) {
    throw new Error(`desktop retained package: ${name} differs from manifest`)
  }
  return contents
}

export async function readVerifiedDesktopRetainedFile(
  directory: string, manifest: DesktopRetainedManifest, name: string,
): Promise<Buffer> {
  return retainedFile(directory, manifest, name)
}

function packageInstaller(value: unknown): VerifiedDesktopPackageInstaller | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('desktop retained package: completion record installer must be an object')
  }
  const installer = value as Record<string, unknown>
  if (typeof installer.filename !== 'string' || installer.filename === ''
    || typeof installer.size !== 'number' || !Number.isSafeInteger(installer.size) || installer.size <= 0
    || typeof installer.sha512 !== 'string' || installer.sha512 === '') {
    throw new Error('desktop retained package: completion record installer identity is invalid')
  }
  return { filename: installer.filename, size: installer.size, sha512: installer.sha512 }
}

/** Read kernel and source evidence without opening installer binaries. */
export async function readVerifiedDesktopPackageRecord(
  directory: string,
  manifest: DesktopRetainedManifest,
  publicUrl: string,
): Promise<VerifiedDesktopPackageRecord> {
  const source = manifest.source
  const filename = desktopBuildRecordFilename(source.target)
  const contents = await retainedFile(directory, manifest, filename)
  let value: unknown
  try { value = JSON.parse(contents.toString('utf8')) }
  catch { throw new Error('desktop retained package: invalid completion record') }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('desktop retained package: completion record must be an object')
  }
  const record = value as Record<string, unknown>
  if (record.schemaVersion !== 1 || record.target !== source.target || record.version !== source.version
    || (record.channel ?? 'nightly') !== source.channel || record.environment !== source.preset
    || record.publicUrl !== publicUrl) {
    throw new Error('desktop retained package: completion record identity differs from retained build')
  }
  if (record.commit !== source.commit || (record.dirty !== undefined && typeof record.dirty !== 'boolean')) {
    throw new Error('desktop retained package: completion record source identity is invalid')
  }
  const installer = packageInstaller(record.installer)
  return {
    commit: source.commit,
    dirty: record.dirty === true,
    fingerprintKernel: validateDesktopFingerprintKernelEvidence(record.fingerprintKernel,
      `${filename} fingerprint kernel evidence`),
    ...installer === undefined ? {} : { installer },
  }
}

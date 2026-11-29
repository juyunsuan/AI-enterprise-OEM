/** Validate one production installer and hold its frozen bytes through COS publication. */
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DesktopRetainedManifest } from './desktop-release-store.ts'
import type { DesktopPublishRoute } from './desktop-publish-route.ts'
import { load } from 'js-yaml'
import { desktopLatestInstallerFilename, desktopUpdateMetadataFilename, desktopWebsiteInstallerUrl, resolveDesktopAutoUpdateConfig } from './desktop-auto-update-environment.mjs'
import { readVerifiedDesktopPackageRecord, readVerifiedDesktopRetainedFile, type VerifiedDesktopPackageInstaller } from './desktop-retained-package-record.ts'
import { createDesktopCos, DESKTOP_COS_REGION, type DesktopCosCredentials } from './desktop-cos.ts'
import { cosOperation } from './cos-operation.ts'
import { desktopArtifactDigest, freezeDesktopUploadArtifact, type DesktopObjectDigest,
  type DesktopPublishTransport, type FrozenDesktopArtifact } from './desktop-publish.ts'
import { DesktopCosOperationError } from './desktop-publication-failure.ts'
import type { DesktopSingleUploadPlan } from './desktop-upload-types.ts'
import type { DesktopPackageKernelVerifier } from './desktop-fingerprint-kernel-evidence.ts'

/** Verified frozen file and destination; the caller closes the source after publication. */
export interface DesktopWebsiteInstaller {
  readonly plan: DesktopSingleUploadPlan
  readonly digest: DesktopObjectDigest
  readonly md5: string
  readonly contentDisposition: string
  readonly source: FrozenDesktopArtifact
}

async function packageInstallerIdentity(directory: string, manifest: DesktopRetainedManifest,
  filename: string, version: string, channel: string): Promise<VerifiedDesktopPackageInstaller> {
  if (channel !== 'nightly' && channel !== 'stable') throw new Error('website installer: retained updater channel is invalid')
  const metadataName = desktopUpdateMetadataFilename(version, 'win32', channel)
  const contents = await readVerifiedDesktopRetainedFile(directory, manifest, metadataName)
  let parsed: unknown
  try { parsed = load(contents.toString('utf8')) }
  catch { throw new Error('website installer: retained updater metadata is invalid') }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('website installer: retained updater metadata must be an object')
  }
  const metadata = parsed as Record<string, unknown>
  if (metadata.version !== version || !Array.isArray(metadata.files)) {
    throw new Error('website installer: retained updater metadata identity is invalid')
  }
  const candidates: unknown[] = metadata.files
  const matches = candidates.filter((value): value is Record<string, unknown> => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
    const file = value as Record<string, unknown>
    return file.url === filename || file.path === filename
  })
  if (matches.length !== 1) throw new Error('website installer: retained updater metadata must identify the installer exactly once')
  const [installer] = matches
  if (installer === undefined || typeof installer.size !== 'number' || !Number.isSafeInteger(installer.size) || installer.size <= 0
    || typeof installer.sha512 !== 'string' || installer.sha512 === '') {
    throw new Error('website installer: retained updater metadata installer identity is invalid')
  }
  return { filename, size: installer.size, sha512: installer.sha512 }
}

/**
 * Check production build identity and hash only the selected installer once.
 * @param directory Retained build directory on the original runner.
 * @param manifest Trusted retained build inventory matched against GitHub evidence.
 * @param route Pinned build identity from the credential-free routing job.
 * @param repository Repository expected by the workflow.
 * @param bucket Approved production COS bucket.
 * @param verifyKernel Final installer kernel verifier, run before upload credentials are read.
 * @returns Frozen verified installer bytes; callers must close the source in finally.
 */
export async function prepareWebsiteInstaller(directory: string, manifest: DesktopRetainedManifest,
  route: DesktopPublishRoute, repository: string, bucket: string,
  verifyKernel: DesktopPackageKernelVerifier): Promise<DesktopWebsiteInstaller> {
  const source = manifest.source
  if (route.preset !== 'production' || source.preset !== 'production'
    || source.repository !== repository || source.runId !== route.runId || source.attempt !== route.attempt
    || source.commit !== route.commit || source.runnerName !== route.runnerName || source.target !== route.target
    || source.sourceRef !== route.sourceRef || source.channel !== route.channel
    || source.qualification !== (route.target === 'win-x64' ? 'signed' : 'notarized')
    || !/^(?:master|dsh-v[0-9][0-9A-Za-z.-]*)$/u.test(source.sourceRef)) {
    throw new Error('website installer: build identity or production qualification mismatch')
  }
  const windows = route.target === 'win-x64'
  const platform = windows ? 'win32' : 'darwin'
  const arch = route.target === 'mac-arm64' ? 'arm64' : 'x64'
  const update = resolveDesktopAutoUpdateConfig({
    DSH_DESKTOP_AUTO_UPDATE_ENV: 'production', DSH_DESKTOP_UPDATE_CHANNEL: source.channel,
  }, platform, arch)
  const record = await readVerifiedDesktopPackageRecord(directory, manifest, update.publicUrl)
  const filename = `awbotdsh-${source.version}-${route.target}.${windows ? 'exe' : 'dmg'}`
  const file = manifest.files.find(item => item.name === filename)
  if (!file) throw new Error('website installer: selected installer is absent from build manifest')
  const approved = windows
    ? await packageInstallerIdentity(directory, manifest, filename, source.version, source.channel)
    : record.installer
  if (approved === undefined || approved.filename !== filename
    || approved.size !== file.size || approved.sha512 !== file.sha512) {
    throw new Error('website installer: installer identity differs from retained packaging evidence')
  }
  const path = join(directory, file.name)
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('website installer: expected a regular installer file')
  const sha512 = createHash('sha512')
  const sha256 = createHash('sha256')
  let size = 0
  for await (const bytes of createReadStream(path) as AsyncIterable<Buffer>) {
    size += bytes.length
    sha512.update(bytes)
    sha256.update(bytes)
  }
  const digest = { size, sha512: sha512.digest('base64') }
  if (size !== file.size || digest.sha512 !== file.sha512) throw new Error('website installer: SHA-512 or size differs from build manifest')
  const key = `desktop/${desktopLatestInstallerFilename(route.target)}`
  const contentDisposition = `attachment; filename="${file.name}"`
  const artifact = { path, filename: file.name, key, channelMetadata: false,
    contentDisposition, expectedSize: size, expectedSha512: digest.sha512,
    expectedSha256: sha256.digest('hex'),
    contentType: windows ? 'application/vnd.microsoft.portable-executable' : 'application/x-apple-diskimage' }
  const frozen = await freezeDesktopUploadArtifact(artifact)
  try {
    if (frozen.path === undefined) throw new Error('website installer: frozen installer path is unavailable')
    await verifyKernel({ packagePath: frozen.path, targetName: route.target, evidence: record.fingerprintKernel,
      packageSize: size, packageSha512: digest.sha512 })
    const confirmed = await desktopArtifactDigest({ ...artifact, path: frozen.path })
    if (confirmed.size !== frozen.fingerprint.size || confirmed.sha512 !== frozen.fingerprint.sha512) {
      throw new Error('website installer: frozen installer changed during kernel verification')
    }
    return { source: frozen, digest, contentDisposition, md5: frozen.fingerprint.md5, plan: {
      environment: 'production', target: route.target, version: source.version,
      fingerprintKernel: record.fingerprintKernel, commit: record.commit, dirty: record.dirty,
      bucket, publicUrl: desktopWebsiteInstallerUrl(route.target),
      secretIdEnvName: 'DOWNLOAD_PROD_COS_SECRET_ID', secretKeyEnvName: 'DOWNLOAD_PROD_COS_SECRET_KEY',
      artifacts: [{ ...artifact, path: frozen.path }],
    } }
  } catch (error) {
    await frozen.close()
    throw error
  }
}

/**
 * Reconcile an earlier upload or replace the fixed object once using the already verified handle.
 * @param installer Open installer verified against the selected build.
 * @param credentials Production upload credentials, never logged.
 * @param transport Read-only reconciliation adapter using the same destination.
 * @param record Durable event writer; intent must persist before the remote write.
 * @param options Optional COS factory and durable completion evidence; completed uploads cannot replace different remote bytes.
 * @returns Whether bytes were uploaded or an existing identical object was reused.
 */
export async function uploadWebsiteInstaller(installer: DesktopWebsiteInstaller, credentials: DesktopCosCredentials,
  transport: Pick<DesktopPublishTransport, 'read'>,
  record: (event: 'upload-intent' | 'uploaded') => Promise<void>,
  options: { createClient?: typeof createDesktopCos; previouslyUploaded?: boolean } = {},
): Promise<'uploaded' | 'present'> {
  const artifact = installer.plan.artifacts[0]
  const matches = (remote: DesktopObjectDigest | null) =>
    remote?.size === installer.digest.size && remote.sha512 === installer.digest.sha512
  const remote = await transport.read(artifact.key, false)
  if (options.previouslyUploaded && !matches(remote)) throw new Error(`website installer: recorded upload no longer matches remote bytes (${remote === null ? 'object missing' : 'bytes changed'}); select and approve a new publication`)
  if (matches(remote) && remote?.contentDisposition === installer.contentDisposition) {
    await record('uploaded')
    return 'present'
  }
  await record('upload-intent')
  const body = installer.source.body()
  const cos = (options.createClient ?? createDesktopCos)(credentials)
  try {
    await cosOperation(cos, 900_000, () => cos.putObject({ Bucket: installer.plan.bucket, Region: DESKTOP_COS_REGION,
      Key: artifact.key, Body: body, ContentLength: installer.digest.size, ContentType: artifact.contentType,
      Headers: { 'Content-MD5': installer.md5, 'Content-Disposition': installer.contentDisposition },
    }))
  } catch (error) { throw new DesktopCosOperationError('PutObject', error) }
  finally {
    body.destroy()
    if (!body.closed) await once(body, 'close')
  }
  const confirmed = await transport.read(artifact.key, false)
  if (!matches(confirmed)) throw new Error(`website installer: remote bytes unconfirmed; expected ${JSON.stringify(installer.digest)}, observed ${JSON.stringify(confirmed)}; reconcile before retrying`)
  if (confirmed?.contentDisposition !== installer.contentDisposition) throw new Error(`website installer: remote download filename unconfirmed; expected ${JSON.stringify(installer.contentDisposition)}, observed ${JSON.stringify(confirmed?.contentDisposition ?? null)}; inspect COS metadata before retrying`)
  await record('uploaded')
  return 'uploaded'
}

/**
 * Publish the profile plugin tarballs a desktop build already prepared, so a client can
 * update each plugin from the source that plugin declares in its own manifest.
 *
 * `prepare-package-set` copies every selected package into
 * `<target>/package-set/desktop-packages/` and records its name, version, file, byte count
 * and sha512 in `desktop-packages.json`. This script re-reads that manifest, keeps the
 * packages that declare `dsh.update.sources` (the product's own plugins), writes
 * `plugins-index.json` next to them, and uploads the index plus those tarballs to one
 * GitHub release. The upload is deliberately separate from the installer upload: an index
 * or a package can be republished without rebuilding the installer.
 *
 * Usage: `pnpm --filter @deepseek-ai/dsh-desktop exec tsx scripts/publish-plugin-packages.ts win-x64 --release v1.8.1 [--check]`
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { desktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { DESKTOP_PACKAGES_DIR, DESKTOP_PACKAGE_SET_FILE } from '../src/core-package-set.ts'

/** The Desktop targets a package set can be prepared for. */
type BuildTarget = Parameters<typeof desktopTargetBuildPaths>[0]

const BUILD_TARGETS = ['mac-arm64', 'mac-x64', 'win-x64'] as const satisfies readonly BuildTarget[]

/** The package-set manifest `prepare-package-set` writes. */
interface PackageRecord {
  name: string
  version: string
  file: string
  bytes: number
  integrity: string
}

/** One published plugin release, as an `index` update source reads it. */
interface PluginIndexEntry {
  name: string
  version: string
  tarball: string
  sha256: string
  bytes: number
  /** The release tag the asset was published under. */
  release: string
}

const INDEX_FILE = 'plugins-index.json'

/**
 * Read the packages that declare their own update sources. A package with no manifest, no
 * `dsh.bundle`, or no `dsh.update` block is a framework or transitive copy, not something a
 * client should update on its own, so it stays out of the index.
 * @param packagesRoot - the `desktop-packages` directory holding the tarballs.
 * @param records - the package-set manifest records.
 * @returns the records that ship an update declaration, in manifest order.
 */
export function selectPublishable(records: readonly PackageRecord[], packagesRoot: string): PackageRecord[] {
  return records.filter((record) => {
    const path = join(packagesRoot, record.file)
    if (!existsSync(path)) return false
    const manifest = readTarballManifest(path)
    return typeof manifest?.name === 'string' && manifest.dsh?.bundle !== undefined && manifest.dsh?.update !== undefined
  })
}

/**
 * Build the index document for one release.
 * @param records - the publishable package records.
 * @param packagesRoot - directory the tarballs live in, used for SHA-256.
 * @param release - release tag the assets are published under.
 * @param repository - `owner/name` the release belongs to.
 * @returns the index entries, ordered by package name.
 */
export function buildPluginIndex(
  records: readonly PackageRecord[], packagesRoot: string, release: string, repository: string,
): PluginIndexEntry[] {
  return records.map(record => ({
    name: record.name,
    version: record.version,
    tarball: `https://github.com/${repository}/releases/download/${release}/${record.file}`,
    sha256: sha256File(join(packagesRoot, record.file)),
    bytes: record.bytes,
    release,
  })).sort((left, right) => left.name.localeCompare(right.name))
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/**
 * Read `package.json` out of a npm tarball without extracting it. Node can read a member of
 * a `.tgz` only through its own file layout, so the script lists the archive instead:
 * `package/package.json` is npm's fixed member path.
 * @param tarball - the packed `.tgz` path.
 * @returns the manifest, or undefined when the archive names none.
 */
function readTarballManifest(tarball: string): { name?: string; dsh?: { bundle?: unknown; update?: unknown } } | undefined {
  try {
    // Windows builds of GNU tar read a drive-qualified path as a remote host without this flag.
    const listing = execFileSync('tar', ['--force-local', '-tzf', tarball], { encoding: 'utf8' })
    const entry = listing.split('\n').find(line => /(?:^|\/)package\/package\.json$/u.test(line))
    if (entry === undefined) return undefined
    const body = execFileSync('tar', ['--force-local', '-xzOf', tarball, entry], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })
    return JSON.parse(body) as { name?: string; dsh?: { bundle?: unknown; update?: unknown } }
  } catch {
    return undefined
  }
}

/** Resolve the package-set directory of one built target. */
function packagesRootFor(target: BuildTarget): string {
  const paths = desktopTargetBuildPaths(target)
  return join(paths.packageSet, DESKTOP_PACKAGES_DIR)
}

/** Name the target to publish, rejecting an unknown one before anything is uploaded. */
function selectedTarget(requested: string | undefined): BuildTarget {
  if (requested === undefined) return 'win-x64'
  const found = BUILD_TARGETS.find(name => name === requested)
  if (found === undefined) throw new Error(`plugin publish: unsupported target ${requested}`)
  return found
}

/** The repository slug the release belongs to. */
function repositorySlug(): string {
  const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim()
  const match = /[:/]([^/:]+\/[^/]+?)(?:\.git)?$/u.exec(remote)
  if (match?.[1] === undefined) throw new Error('plugin publish: cannot read the origin repository slug')
  return match[1]
}

function main(): void {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter(argument => argument !== '--'),
    allowPositionals: true,
    options: { release: { type: 'string' }, set: { type: 'string' }, check: { type: 'boolean', default: false } },
  })
  const target = selectedTarget(positionals[0])
  if (positionals.length > 1) throw new Error('plugin publish: expected at most one target')
  const release = values.release?.trim()
  if (release === undefined || release === '') throw new Error('plugin publish: --release <tag> is required')
  const packagesRoot = values.set === undefined ? packagesRootFor(target) : resolve(values.set)
  const manifestPath = join(packagesRoot, '..', DESKTOP_PACKAGE_SET_FILE)
  if (!existsSync(manifestPath)) {
    throw new Error(`plugin publish: no package set at ${packagesRoot}; run prepare:packages first`)
  }
  const records = JSON.parse(readFileSync(manifestPath, 'utf8')).packages as PackageRecord[]
  const publishable = selectPublishable(records, packagesRoot)
  if (publishable.length === 0) throw new Error('plugin publish: no package in the set declares dsh.update sources')
  const repository = repositorySlug()
  const index = buildPluginIndex(publishable, packagesRoot, release, repository)
  const indexPath = join(packagesRoot, INDEX_FILE)
  writeFileSync(indexPath, `${JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(), repository, release, plugins: index }, null, 2)}\n`)
  console.log(`plugin publish: ${index.length} plugin(s) indexed for ${release} from ${repository}`)
  for (const entry of index) console.log(`  ${entry.name} ${entry.version} sha256=${entry.sha256.slice(0, 16)}… ${entry.bytes}B`)
  if (values.check === true) {
    console.log(`plugin publish: --check wrote ${indexPath}; nothing was uploaded`)
    return
  }
  const files = [...publishable.map(record => join(packagesRoot, record.file)), indexPath]
  const missing = files.filter(file => !existsSync(file) || statSync(file).size === 0)
  if (missing.length > 0) throw new Error(`plugin publish: missing or empty asset(s): ${missing.map(file => basename(file)).join(', ')}`)
  execFileSync('gh', ['release', 'upload', release, ...files, '--clobber'], { stdio: 'inherit' })
  console.log(`plugin publish: uploaded ${files.length} asset(s) to ${release}`)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) main()

/**
 * The private workspace packages that packed dsh family members require at runtime.
 *
 * `pnpm pack` leaves private packages out of a release family, and a registry
 * cannot serve them either, so the Desktop package set must carry them itself:
 * packaging packs them locally, and publishing uploads them with the plugins.
 */

import { globSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { releaseFamily } from '../../../scripts/release/families.ts'

/**
 * The declarations whose members the Desktop package set must ship: the same
 * required sections `prepare-package-set.ts` walks, without the optional ones
 * it may silently skip.
 */
const REQUIRED_SECTIONS = ['dependencies', 'peerDependencies'] as const

/** One private workspace package travelling inside the package set. */
export interface PrivateClosureEntry {
  readonly name: string
  readonly directory: string
  readonly manifest: Readonly<Record<string, unknown>>
}

function dependencyNames(manifest: Readonly<Record<string, unknown>>, section: string): string[] {
  const value = manifest[section]
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.keys(value)
}

/**
 * Resolve the workspace root from this module's location, so both the pack and
 * publish entry points agree no matter which directory spawned them.
 * @returns The `awbotdsh-client` workspace root.
 */
export function workspaceRoot(): string {
  return resolve(import.meta.dirname, '../../..')
}

/**
 * Walk the packed family's required declarations and collect every private
 * workspace package reachable from them.
 * @param root - the workspace root; resolved from this module by default.
 * @returns The closure entries, ordered by package name.
 */
export function selectPrivateWorkspaceClosure(root: string = workspaceRoot()): PrivateClosureEntry[] {
  const workspace = yaml.load(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')) as { packages: string[] }
  const privateMembers = new Map<string, PrivateClosureEntry>()
  for (const manifestPath of globSync(workspace.packages.map(pattern => `${pattern}/package.json`), { cwd: root })) {
    const manifest = JSON.parse(readFileSync(resolve(root, manifestPath), 'utf8')) as Record<string, unknown>
    if (manifest.private !== true) continue
    if (typeof manifest.name !== 'string' || manifest.name === '') continue
    privateMembers.set(manifest.name, {
      name: manifest.name,
      directory: dirname(manifestPath.replaceAll('\\', '/')),
      manifest,
    })
  }
  // The packed family names the seeds; a private package one of them requires
  // is left out of the family by `pnpm pack` and must travel with the set.
  const pending: Readonly<Record<string, unknown>>[] = releaseFamily('dsh').members(root).map(member => member.manifest)
  const selected = new Map<string, PrivateClosureEntry>()
  while (pending.length > 0) {
    const manifest = pending.pop()
    if (manifest === undefined) continue
    for (const section of REQUIRED_SECTIONS) {
      for (const dependency of dependencyNames(manifest, section)) {
        if (selected.has(dependency)) continue
        const member = privateMembers.get(dependency)
        if (member === undefined) continue
        selected.set(dependency, member)
        pending.push(member.manifest)
      }
    }
  }
  return [...selected.values()].sort((left, right) => left.name.localeCompare(right.name))
}

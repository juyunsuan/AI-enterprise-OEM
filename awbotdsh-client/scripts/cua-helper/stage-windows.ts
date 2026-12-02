/** Stage the verified win-x64 CUA helper into the Windows provider package before packing. */
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

interface HelperManifest {
  schemaVersion: number
  platform: string
  buildKey: string
  version: string
  commit?: string
  architecture: string
  executable: string
  sha256: string
  signing: string
  files: Record<string, string>
}

const { values } = parseArgs({ options: { from: { type: 'string' } }, allowPositionals: false })
if (!values.from) throw new Error('Usage: stage-windows.ts --from <extracted-helper-directory>')
const source = resolve(values.from)
const root = resolve(import.meta.dirname, '../..')
const packageRoot = join(root, 'packages/experimental/cua-windows')
const destination = join(packageRoot, 'native/bin/win-x64')
const manifestPath = join(source, 'cua-helper.json')
if (!existsSync(manifestPath)) throw new Error(`CUA helper manifest is missing: ${manifestPath}`)
if (existsSync(destination)) throw new Error('CUA staging requires an empty native/bin/win-x64; use a clean release checkout')

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as HelperManifest
const expectedKey = process.env.CUA_EXPECTED_BUILD_KEY
if (manifest.schemaVersion !== 1) throw new Error('CUA helper manifest schemaVersion must be 1')
if (manifest.platform !== 'windows') throw new Error('CUA helper manifest platform must be windows')
if (manifest.architecture !== 'x64') throw new Error('CUA helper manifest architecture must be x64')
if (manifest.executable !== 'dsh-cua-windows.exe') throw new Error('CUA helper executable name is unexpected')
if (expectedKey !== undefined && manifest.buildKey !== expectedKey) throw new Error('CUA helper buildKey differs from the selected build')
if (Object.keys(manifest.files).length === 0) throw new Error('CUA helper manifest files are missing')

const digest = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')
const executable = join(source, manifest.executable)
if (!existsSync(executable) || !statSync(executable).isFile()) throw new Error('CUA helper executable is missing')
if (digest(executable) !== manifest.sha256) throw new Error('CUA helper executable digest differs from its manifest')
for (const [relative, expected] of Object.entries(manifest.files)) {
  if (relative === 'cua-helper.json' || relative.includes('..') || relative.startsWith('/') || relative.includes('\\')) {
    throw new Error(`CUA helper manifest contains an unsafe file: ${relative}`)
  }
  const file = join(source, ...relative.split('/'))
  if (!existsSync(file) || !statSync(file).isFile()) throw new Error(`CUA helper file is missing: ${relative}`)
  if (digest(file) !== expected) throw new Error(`CUA helper file digest differs: ${relative}`)
}

mkdirSync(destination, { recursive: true })
for (const relative of Object.keys(manifest.files)) {
  if (relative === 'cua-helper.json') continue
  cpSync(join(source, ...relative.split('/')), join(destination, ...relative.split('/')))
}
const manifestTarget = join(packageRoot, 'cua-helper.json')
if (existsSync(manifestTarget)) throw new Error('CUA helper manifest already exists in the provider package')
writeFileSync(manifestTarget, `${JSON.stringify(manifest, null, 2)}\n`)
if (readdirSync(destination).length === 0) throw new Error('CUA helper staging produced an empty native/bin/win-x64')
console.log(`CUA Windows helper staged from ${manifest.commit ?? manifest.buildKey}`)

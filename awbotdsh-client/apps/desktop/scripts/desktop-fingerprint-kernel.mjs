import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DESKTOP_FINGERPRINT_KERNEL_ENV = 'AWBOTDSH_PACKAGE_KERNEL_DIR'
export const DESKTOP_FINGERPRINT_KERNEL_LICENSE = 'LICENSE.ungoogled-chromium.txt'
const KERNEL_MANIFEST = 'AWBOTDSH_KERNEL.json'
const KERNEL_README = fileURLToPath(new URL('../resources/kernels/README.md', import.meta.url))
const CLIENT_ROOT = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)))
const REPOSITORY_ROOT = realpathSync(fileURLToPath(new URL('../../../../', import.meta.url)))
const VERSION_PATTERN = /\d+\.\d+\.\d+\.\d+/u
const EXECUTABLES = {
  win32: ['chrome.exe', 'chromium.exe', 'thorium.exe'],
  darwin: ['chrome', 'chromium', 'Chromium'],
}

function fail(message) {
  throw new Error(`desktop fingerprint kernel: ${message}`)
}

function portable(path) {
  return path.replaceAll('\\', '/')
}

function contained(root, path) {
  const child = relative(root, path)
  return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)
}

function overlaps(root, path) {
  return resolve(root) === resolve(path) || contained(resolve(root), resolve(path)) || contained(resolve(path), resolve(root))
}

function canonicalDestination(path) {
  let existing = resolve(path)
  const missing = []
  while (true) {
    const details = lstatSync(existing, { throwIfNoEntry: false })
    if (details?.isSymbolicLink()) fail(`target-owned staging path must not contain a symbolic link or junction: ${existing}`)
    if (details !== undefined && !details.isDirectory()) fail(`target-owned staging path is not a directory: ${existing}`)
    const parent = dirname(existing)
    if (parent === existing) return join(realpathSync(existing), ...missing)
    missing.unshift(basename(existing))
    existing = parent
  }
}

function verifyDestination(path, expected) {
  if (canonicalDestination(path) !== expected) fail('target-owned staging path changed during kernel preparation')
  const details = lstatSync(expected, { throwIfNoEntry: false })
  if (details?.isSymbolicLink()) fail('target-owned staging directory must not be a symbolic link')
}

function inventory(root) {
  const entries = []
  const canonicalRoot = realpathSync(root)
  const visit = (directory) => {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name)
      const details = lstatSync(path)
      if (details.isSymbolicLink()) {
        const link = readlinkSync(path)
        if (isAbsolute(link)) fail(`symlink ${path} must use a relative target inside the kernel directory`)
        let target
        try { target = realpathSync(path) }
        catch (error) { fail(`symlink ${path} must resolve to an existing path inside the kernel directory: ${error instanceof Error ? error.message : String(error)}`) }
        if (!contained(canonicalRoot, target)) {
          fail(`symlink ${path} must resolve to an existing path inside the kernel directory`)
        }
        entries.push({ kind: 'symlink', path: portable(relative(canonicalRoot, path)),
          target: portable(relative(canonicalRoot, target)) })
      }
      else if (details.isDirectory()) visit(path)
      else if (details.isFile()) {
        entries.push({ kind: 'file', path: portable(relative(canonicalRoot, path)), size: details.size,
          executable: (details.mode & 0o111) !== 0 })
      }
      else fail(`unsupported filesystem entry ${path}`)
    }
  }
  visit(canonicalRoot)
  return entries
}

async function sha256(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function windowsExecutable(bytes, path) {
  if (bytes.length < 64 || bytes.readUInt16LE(0) !== 0x5a4d) fail(`executable is not a Windows PE executable: ${path}`)
  const pe = bytes.readUInt32LE(60)
  if (pe + 26 > bytes.length || bytes.readUInt32LE(pe) !== 0x00004550) fail(`executable has an invalid PE header: ${path}`)
  const sections = bytes.readUInt16LE(pe + 6)
  const optionalSize = bytes.readUInt16LE(pe + 20)
  const characteristics = bytes.readUInt16LE(pe + 22)
  const optional = pe + 24
  const sectionTable = optional + optionalSize
  if (bytes.readUInt16LE(pe + 4) !== 0x8664 || (characteristics & 0x0002) === 0 || (characteristics & 0x2000) !== 0
    || optionalSize < 112 || sectionTable + sections * 40 > bytes.length || bytes.readUInt16LE(optional) !== 0x20b
    || sections === 0) fail(`executable is not a usable Windows x64 PE32+ executable: ${path}`)
  const entryPoint = bytes.readUInt32LE(optional + 16)
  const sectionAlignment = bytes.readUInt32LE(optional + 32)
  const fileAlignment = bytes.readUInt32LE(optional + 36)
  const imageSize = bytes.readUInt32LE(optional + 56)
  const headersSize = bytes.readUInt32LE(optional + 60)
  const directories = bytes.readUInt32LE(optional + 108)
  if (sectionAlignment === 0 || fileAlignment === 0 || imageSize === 0 || headersSize === 0
    || headersSize > bytes.length || headersSize > imageSize || entryPoint >= imageSize
    || directories > Math.floor((optionalSize - 112) / 8)) fail(`executable has an invalid PE32+ image layout: ${path}`)
  let entrySection
  for (let index = 0; index < sections; index += 1) {
    const section = sectionTable + index * 40
    const virtualSize = bytes.readUInt32LE(section + 8)
    const virtualAddress = bytes.readUInt32LE(section + 12)
    const rawSize = bytes.readUInt32LE(section + 16)
    const rawPointer = bytes.readUInt32LE(section + 20)
    const sectionCharacteristics = bytes.readUInt32LE(section + 36)
    if (virtualAddress === 0 || virtualAddress >= imageSize
      || virtualAddress + Math.max(virtualSize, rawSize) > imageSize
      || (rawSize > 0 && (rawPointer < headersSize || rawPointer + rawSize > bytes.length))) {
      fail(`executable has an invalid PE section range: ${path}`)
    }
    if (entryPoint >= virtualAddress && entryPoint < virtualAddress + rawSize
      && (sectionCharacteristics & 0x20000000) !== 0) entrySection = section
  }
  if (entrySection === undefined) fail(`executable has no executable PE section containing its entry point: ${path}`)
}

function machOExecutable(bytes, offset, limit, path, expectedCpu, requireExecutable = true) {
  const sliceSize = limit - offset
  if (offset < 0 || sliceSize < 28) fail(`executable has a truncated Mach-O header: ${path}`)
  const magic = bytes.readUInt32LE(offset)
  const wide = magic === 0xfeedfacf
  if (!wide && magic !== 0xfeedface) fail(`executable is not a supported Mach-O slice: ${path}`)
  const headerSize = wide ? 32 : 28
  if (sliceSize < headerSize) fail(`executable has a truncated Mach-O header: ${path}`)
  const cpu = bytes.readUInt32LE(offset + 4)
  const fileType = bytes.readUInt32LE(offset + 12)
  const commands = bytes.readUInt32LE(offset + 16)
  const commandsSize = bytes.readUInt32LE(offset + 20)
  if ((expectedCpu !== undefined && cpu !== expectedCpu)
    || (requireExecutable ? fileType !== 2 : ![2, 6, 8].includes(fileType))
    || commands === 0 || commands > 4096 || commandsSize < 8
    || commandsSize > sliceSize - headerSize || commandsSize % 4 !== 0) {
    fail(`executable is not a usable macOS Mach-O executable: ${path}`)
  }
  const commandEnd = offset + headerSize + commandsSize
  let cursor = offset + headerSize
  let mainEntry
  let threadEntry
  let text
  const codeSections = []
  for (let index = 0; index < commands; index += 1) {
    if (cursor + 8 > commandEnd) fail(`executable has a truncated Mach-O load-command inventory: ${path}`)
    const command = bytes.readUInt32LE(cursor)
    const size = bytes.readUInt32LE(cursor + 4)
    if (size < 8 || size % 4 !== 0 || cursor + size > commandEnd) fail(`executable has an invalid Mach-O load-command boundary: ${path}`)
    if (command === 0x1 || command === 0x19) {
      if ((command === 0x19) !== wide || size < (wide ? 72 : 56)) fail(`executable has an invalid Mach-O segment command: ${path}`)
      const sectionCount = bytes.readUInt32LE(cursor + (wide ? 64 : 48))
      const sectionSize = wide ? 80 : 68
      if (size !== (wide ? 72 : 56) + sectionCount * sectionSize) fail(`executable has an invalid Mach-O segment inventory: ${path}`)
      const vmAddress = wide ? bytes.readBigUInt64LE(cursor + 24) : BigInt(bytes.readUInt32LE(cursor + 24))
      const virtualSize = wide ? bytes.readBigUInt64LE(cursor + 32) : BigInt(bytes.readUInt32LE(cursor + 28))
      const fileOffset = wide ? bytes.readBigUInt64LE(cursor + 40) : BigInt(bytes.readUInt32LE(cursor + 32))
      const fileSize = wide ? bytes.readBigUInt64LE(cursor + 48) : BigInt(bytes.readUInt32LE(cursor + 36))
      const protections = bytes.readUInt32LE(cursor + (wide ? 60 : 44))
      if (fileOffset > BigInt(sliceSize) || fileSize > BigInt(sliceSize) - fileOffset
        || vmAddress + virtualSize > 0xffffffffffffffffn) fail(`executable has an invalid Mach-O segment range: ${path}`)
      const segment = { name: bytes.toString('ascii', cursor + 8, cursor + 24).replaceAll('\0', ''),
        vmAddress, virtualSize, fileOffset, fileSize, executable: (protections & 4) !== 0 }
      if (segment.name === '__TEXT') text = segment
      for (let sectionIndex = 0; sectionIndex < sectionCount; sectionIndex += 1) {
        const section = cursor + (wide ? 72 : 56) + sectionIndex * sectionSize
        const address = wide ? bytes.readBigUInt64LE(section + 32) : BigInt(bytes.readUInt32LE(section + 32))
        const length = wide ? bytes.readBigUInt64LE(section + 40) : BigInt(bytes.readUInt32LE(section + 36))
        const sectionOffset = wide ? bytes.readBigUInt64LE(section + 48) : BigInt(bytes.readUInt32LE(section + 40))
        const flags = bytes.readUInt32LE(section + (wide ? 64 : 56))
        const zeroFill = [1, 0xc, 0x12].includes(flags & 0xff)
        if (address + length > 0xffffffffffffffffn || address < vmAddress
          || address + length > vmAddress + virtualSize
          || (!zeroFill && length > 0n && (sectionOffset < fileOffset
            || sectionOffset + length > fileOffset + fileSize))) {
          fail(`executable has an invalid Mach-O section range: ${path}`)
        }
        if (!zeroFill && length > 0n && (flags & 0x80000400) !== 0) {
          codeSections.push({ segment, address, length, offset: sectionOffset })
        }
      }
    }
    else if (command === 0x80000028) {
      if (!wide || size !== 24 || mainEntry !== undefined) fail(`executable has an invalid Mach-O LC_MAIN entry command: ${path}`)
      mainEntry = bytes.readBigUInt64LE(cursor + 8)
    }
    else if (command === 5) {
      if (threadEntry !== undefined || size < 16) fail(`executable has an invalid Mach-O thread entry command: ${path}`)
      const flavor = bytes.readUInt32LE(cursor + 8)
      const count = bytes.readUInt32LE(cursor + 12)
      if (size !== 16 + count * 4) fail(`executable has an invalid Mach-O thread-state inventory: ${path}`)
      const register = flavor === 4 ? 16 : flavor === 6 ? 32 : undefined
      if (register !== undefined && count > register) {
        const state = cursor + 16 + register * 4
        threadEntry = BigInt(bytes.readUInt32LE(state)) + (BigInt(bytes.readUInt32LE(state + 4)) << 32n)
      }
    }
    cursor += size
  }
  if (cursor !== commandEnd) fail(`executable has an inconsistent Mach-O load-command inventory: ${path}`)
  if (!requireExecutable) {
    if (codeSections.length === 0) fail(`executable has no file-backed macOS code sections: ${path}`)
    return
  }
  if ((mainEntry === undefined) === (threadEntry === undefined)) fail(`executable must have exactly one Mach-O entry command: ${path}`)
  const mainOffset = mainEntry === undefined || text === undefined ? undefined : text.fileOffset + mainEntry
  const validMainEntry = mainOffset !== undefined && text !== undefined && text.executable
    && mainOffset >= text.fileOffset && mainOffset < text.fileOffset + text.fileSize
    && codeSections.some(section => section.segment === text && mainOffset >= section.offset
      && mainOffset < section.offset + section.length)
  const validThreadEntry = threadEntry !== undefined && codeSections.some(section => section.segment.executable
    && threadEntry >= section.address && threadEntry < section.address + section.length)
  if (!validMainEntry && !validThreadEntry) fail(`executable has no usable Mach-O entry point in an executable segment: ${path}`)
}

function validateMachOImage(bytes, path, arch, requireExecutable) {
  const expected = arch === 'x64' ? 0x01000007 : 0x0100000c
  const magic = bytes.length >= 4 ? bytes.readUInt32LE(0) : 0
  const fatMagic = bytes.length >= 4 ? bytes.readUInt32BE(0) : 0
  if (magic === 0xfeedface || magic === 0xfeedfacf) machOExecutable(bytes, 0, bytes.length, path, expected, requireExecutable)
  else if (fatMagic === 0xcafebabe || fatMagic === 0xcafebabf) {
    const wide = fatMagic === 0xcafebabf
    if (bytes.length < 8) fail(`executable has a truncated universal Mach-O header: ${path}`)
    const count = bytes.readUInt32BE(4)
    const entrySize = wide ? 32 : 20
    const tableEnd = 8 + count * entrySize
    if (count === 0 || count > 64 || tableEnd > bytes.length) fail(`executable has an invalid universal Mach-O inventory: ${path}`)
    let matches = 0
    const slices = []
    const seen = new Set()
    for (let index = 0; index < count; index += 1) {
      const entry = 8 + index * entrySize
      const cpu = bytes.readUInt32BE(entry)
      const offset = wide ? bytes.readBigUInt64BE(entry + 8) : BigInt(bytes.readUInt32BE(entry + 8))
      const size = wide ? bytes.readBigUInt64BE(entry + 16) : BigInt(bytes.readUInt32BE(entry + 12))
      if (offset < BigInt(tableEnd) || offset + size > BigInt(bytes.length)
        || offset > BigInt(Number.MAX_SAFE_INTEGER) || size > BigInt(Number.MAX_SAFE_INTEGER)
        || slices.some(slice => offset < slice.end && slice.start < offset + size)) {
        fail(`executable has an invalid universal Mach-O slice: ${path}`)
      }
      if (seen.has(cpu)) fail(`executable has duplicate universal Mach-O architectures: ${path}`)
      seen.add(cpu)
      machOExecutable(bytes, Number(offset), Number(offset + size), path, cpu, requireExecutable)
      if (cpu === expected) matches += 1
      slices.push({ start: offset, end: offset + size })
    }
    if (matches !== 1) fail(`executable has no macOS ${arch} universal Mach-O slice: ${path}`)
  }
  else fail(`executable is not a supported macOS Mach-O executable: ${path}`)
}

/**
 * Validate executable structure and target CPU without launching the binary.
 * @param {Buffer} bytes Executable bytes.
 * @param {string} path Diagnostic source path.
 * @param {'win32' | 'darwin'} platform Target platform.
 * @param {'x64' | 'arm64'} arch Target CPU architecture.
 */
export function validateDesktopFingerprintExecutable(bytes, path, platform, arch) {
  if (!['win32', 'darwin'].includes(platform) || !['x64', 'arm64'].includes(arch)
    || (platform === 'win32' && arch !== 'x64')) {
    fail(`unsupported target platform or architecture: ${String(platform)}/${String(arch)}`)
  }
  if (platform === 'win32') windowsExecutable(bytes, path)
  else validateMachOImage(bytes, path, arch, true)
}

/**
 * Validate a changed macOS kernel file as target-architecture Mach-O code, not merely as a matching header.
 * @param {Buffer} bytes Candidate code bytes.
 * @param {string} path Diagnostic packaged path.
 * @param {'x64' | 'arm64'} arch Target CPU architecture.
 */
export function validateDesktopFingerprintMachOCode(bytes, path, arch) {
  if (!['x64', 'arm64'].includes(arch)) fail(`unsupported target architecture ${String(arch)}`)
  validateMachOImage(bytes, path, arch, false)
}

function kernelVersion(root, executable, entries) {
  const versions = new Set()
  for (const segment of [basename(root), ...dirname(relative(root, executable)).split(sep)]) {
    const match = VERSION_PATTERN.exec(segment)
    if (match !== null) versions.add(match[0])
  }
  for (const entry of entries) {
    if (entry.kind !== 'file' || dirname(entry.path) !== portable(dirname(relative(root, executable)))) continue
    const match = /^(\d+\.\d+\.\d+\.\d+)\.manifest$/u.exec(basename(entry.path))
    if (match !== null) versions.add(match[1])
  }
  if (versions.size !== 1) {
    fail('input must contain exactly one Chromium version in a four-part directory name or adjacent .manifest filename')
  }
  return [...versions][0]
}

function readKernelManifest(root) {
  let value
  try { value = JSON.parse(readFileSync(join(root, KERNEL_MANIFEST), 'utf8')) }
  catch (error) { fail(`cannot read ${KERNEL_MANIFEST}: ${error instanceof Error ? error.message : String(error)}`) }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(`${KERNEL_MANIFEST} must be an object`)
  if (value.schemaVersion !== 1) fail(`${KERNEL_MANIFEST}.schemaVersion must be 1`)
  return value
}

/**
 * Inspect a self-contained fingerprint Chromium tree without executing it.
 * @param {string} root Kernel directory to inspect.
 * @param {'win32' | 'darwin'} platform Target platform.
 * @param {'x64' | 'arm64'} arch Target architecture.
 * @param {boolean} requireManifest Whether packaging wrote its identity sidecar.
 * @returns Kernel identity and a deterministic digest of every regular file.
 */
export async function inspectDesktopFingerprintKernel(root, platform, arch = 'x64', requireManifest = false) {
  if ((platform === 'win32' && arch !== 'x64') || (platform === 'darwin' && arch !== 'x64' && arch !== 'arm64')) {
    fail(`unsupported target architecture ${String(arch)}`)
  }
  if (typeof root !== 'string' || root.trim() === '' || !isAbsolute(root) || root.includes('\0')) {
    fail('kernel directory must be a nonempty absolute path')
  }
  const details = lstatSync(root, { throwIfNoEntry: false })
  if (details?.isSymbolicLink()) fail(`kernel directory must be a real directory, not a symbolic link: ${root}`)
  if (details === undefined || !details.isDirectory()) fail(`kernel directory does not exist or is not a directory: ${root}`)
  const entries = inventory(root)
  const names = EXECUTABLES[platform]
  if (names === undefined) fail(`unsupported target platform ${String(platform)}`)
  const executables = entries.filter(entry => entry.kind === 'file' && names.includes(basename(entry.path)))
  if (executables.length !== 1) {
    fail(`${root} must contain exactly one ${platform === 'win32' ? 'Windows' : 'macOS'} executable (${names.join(', ')})`)
  }
  const executable = executables[0]
  if (executable.size === 0) fail(`executable is empty: ${join(root, executable.path)}`)
  if (platform !== 'win32' && !executable.executable) fail(`executable lacks its executable bit: ${join(root, executable.path)}`)
  validateDesktopFingerprintExecutable(readFileSync(join(root, executable.path)), join(root, executable.path), platform, arch)
  const licenses = entries.filter(entry => entry.kind === 'file' && basename(entry.path) === DESKTOP_FINGERPRINT_KERNEL_LICENSE)
  if (licenses.length !== 1) fail(`${root} must contain exactly one nonempty ${DESKTOP_FINGERPRINT_KERNEL_LICENSE}`)
  const license = licenses[0]
  if (license.size === 0) fail(`${DESKTOP_FINGERPRINT_KERNEL_LICENSE} is empty`)
  const executableSha256 = await sha256(join(root, executable.path))
  const licenseSha256 = await sha256(join(root, license.path))
  const tree = createHash('sha256')
  for (const entry of entries) {
    if (entry.kind === 'symlink') tree.update(`${entry.path}\0symlink\0${entry.target}\n`)
    else tree.update(`${entry.path}\0${entry.size}\0${await sha256(join(root, entry.path))}\n`)
  }
  const descriptor = {
    version: kernelVersion(root, join(root, executable.path), entries),
    executable: executable.path,
    executableSha256,
    license: license.path,
    licenseSha256,
    treeSha256: tree.digest('hex'),
  }
  if (requireManifest) {
    const manifest = readKernelManifest(root)
    for (const field of ['version', 'executable', 'executableSha256', 'license', 'licenseSha256']) {
      if (manifest[field] !== descriptor[field]) fail(`${KERNEL_MANIFEST}.${field} does not match the packaged kernel`)
    }
  }
  return descriptor
}

/**
 * Validate the externally supplied build input without changing the filesystem.
 * @param {NodeJS.ProcessEnv} environment Packaging environment.
 * @param {'win32' | 'darwin'} platform Target platform.
 * @returns Validated kernel identity.
 */
export async function readDesktopFingerprintKernelInput(environment, platform, arch = 'x64') {
  const configured = environment[DESKTOP_FINGERPRINT_KERNEL_ENV]
  if (configured === undefined || configured.trim() === '') {
    fail(`${DESKTOP_FINGERPRINT_KERNEL_ENV} must name an external fingerprint Chromium directory`)
  }
  if (!isAbsolute(configured)) fail(`${DESKTOP_FINGERPRINT_KERNEL_ENV} must be an absolute path`)
  const root = resolve(configured)
  const details = lstatSync(root, { throwIfNoEntry: false })
  if (details?.isSymbolicLink()) fail(`kernel directory must be a real directory, not a symbolic link: ${root}`)
  if (details === undefined || !details.isDirectory()) fail(`kernel directory does not exist or is not a directory: ${root}`)
  const canonicalRoot = realpathSync(root)
  if ([root, canonicalRoot].some(candidate => [CLIENT_ROOT, REPOSITORY_ROOT].some(repository => overlaps(repository, candidate)))) {
    fail(`${DESKTOP_FINGERPRINT_KERNEL_ENV} must name a directory outside the source repository`)
  }
  return inspectDesktopFingerprintKernel(root, platform, arch)
}

/**
 * Freeze the validated external input as a raw tree for one supervised build.
 * @param {NodeJS.ProcessEnv} environment Packaging environment.
 * @param {'win32' | 'darwin'} platform Target platform.
 * @param {'x64' | 'arm64'} arch Target architecture.
 * @param {string} destination New target-owned directory outside the source repository.
 * @returns Identity of the frozen raw tree.
 */
export async function freezeDesktopFingerprintKernelInput(environment, platform, arch, destination) {
  const input = await readDesktopFingerprintKernelInput(environment, platform, arch)
  const source = realpathSync(resolve(environment[DESKTOP_FINGERPRINT_KERNEL_ENV]))
  const requestedTarget = resolve(destination)
  const canonicalTarget = canonicalDestination(requestedTarget)
  if (overlaps(source, canonicalTarget) || overlaps(CLIENT_ROOT, canonicalTarget) || overlaps(REPOSITORY_ROOT, canonicalTarget)) {
    fail('frozen kernel directory must be outside the source repository and separate from its input')
  }
  if (existsSync(canonicalTarget)) fail('frozen kernel directory already exists')
  mkdirSync(dirname(canonicalTarget), { recursive: true })
  const temporary = mkdtempSync(join(dirname(canonicalTarget), `.${basename(canonicalTarget)}-freeze-`))
  try {
    cpSync(source, temporary, { recursive: true, dereference: false, verbatimSymlinks: true })
    const frozen = await inspectDesktopFingerprintKernel(temporary, platform, arch)
    if (JSON.stringify(frozen) !== JSON.stringify(input)) fail('frozen kernel differs from the validated input')
    verifyDestination(requestedTarget, canonicalTarget)
    await renameRetrying(temporary, canonicalTarget)
    return frozen
  } finally { rmSync(temporary, { recursive: true, force: true }) }
}

/**
 * Move a freshly written kernel tree into place.
 *
 * Windows scanners (antivirus, the Search indexer) can hold handles on a tree
 * that was just copied, making the directory move fail with EPERM/EBUSY for a
 * few seconds. Retry for a bounded window instead of failing the whole build;
 * the tree was already verified before this point, so retrying changes nothing.
 * @param {string} source Verified staging directory.
 * @param {string} destination Final target-owned directory.
 */
async function renameRetrying(source, destination) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameSync(source, destination)
      return
    } catch (error) {
      const code = typeof error === 'object' && error !== null ? error.code : undefined
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(code) || attempt >= 120) throw error
      await new Promise(resolvePromise => { setTimeout(resolvePromise, 250) })
    }
  }
}

/**
 * Copy a validated kernel into target-owned staging and write its packaged identity sidecar.
 * @param {NodeJS.ProcessEnv} environment Packaging environment.
 * @param {'win32' | 'darwin'} platform Target platform.
 * @param {string} destination Target-owned kernels directory.
 * @returns Identity of the staged tree, including its final tree digest.
 */
export async function prepareDesktopFingerprintKernel(environment, platform, arch, destination) {
  const input = await readDesktopFingerprintKernelInput(environment, platform, arch)
  const source = realpathSync(resolve(environment[DESKTOP_FINGERPRINT_KERNEL_ENV]))
  const requestedTarget = resolve(destination)
  const canonicalTarget = canonicalDestination(requestedTarget)
  if (overlaps(source, canonicalTarget)) {
    fail('source and target-owned staging directories must not overlap')
  }
  mkdirSync(dirname(canonicalTarget), { recursive: true })
  const temporary = mkdtempSync(join(dirname(canonicalTarget), `.${basename(canonicalTarget)}-staging-`))
  try {
    const versionDirectory = join(temporary, input.version)
    mkdirSync(versionDirectory, { recursive: true })
    cpSync(source, versionDirectory, { recursive: true, dereference: false, verbatimSymlinks: true })
    copyFileSync(KERNEL_README, join(temporary, 'README.md'))
    writeFileSync(join(temporary, KERNEL_MANIFEST), `${JSON.stringify({
      schemaVersion: 1,
      version: input.version,
      executable: portable(join(input.version, input.executable)),
      executableSha256: input.executableSha256,
      license: portable(join(input.version, input.license)),
      licenseSha256: input.licenseSha256,
    }, null, 2)}\n`)
    const staged = await inspectDesktopFingerprintKernel(temporary, platform, arch, true)
    const copied = await inspectDesktopFingerprintKernel(versionDirectory, platform, arch)
    if (copied.treeSha256 !== input.treeSha256) fail('staged kernel tree differs from the validated input')
    if (staged.version !== input.version || staged.executableSha256 !== input.executableSha256
      || staged.licenseSha256 !== input.licenseSha256) fail('staged kernel differs from the validated input')
    verifyDestination(requestedTarget, canonicalTarget)
    const evidencePath = join(dirname(canonicalTarget), 'fingerprint-kernel-input.json')
    const temporaryEvidence = `${evidencePath}.${randomUUID()}.tmp`
    writeFileSync(temporaryEvidence, `${JSON.stringify({
      schemaVersion: 1, platform, arch, input, staged,
    }, null, 2)}\n`, { flag: 'wx', flush: true })
    try { renameSync(temporaryEvidence, evidencePath) }
    catch (error) { rmSync(temporaryEvidence, { force: true }); throw error }
    rmSync(canonicalTarget, { recursive: true, force: true })
    await renameRetrying(temporary, canonicalTarget)
    return staged
  }
  catch (error) {
    rmSync(temporary, { recursive: true, force: true })
    throw error
  }
}

function validEvidenceDescriptor(value) {
  return typeof value === 'object' && value !== null
    && [value.version, value.executable, value.license].every(field => typeof field === 'string' && field.length > 0)
    && [value.executableSha256, value.licenseSha256, value.treeSha256].every(field => /^[a-f0-9]{64}$/u.test(field))
}

function validatedInputEvidence(expectedRoot, platform, arch) {
  const path = join(dirname(expectedRoot), 'fingerprint-kernel-input.json')
  const details = lstatSync(path, { throwIfNoEntry: false })
  if (details?.isSymbolicLink()) fail('fingerprint kernel input evidence must not be a symbolic link or junction')
  if (details === undefined || !details.isFile()) fail('missing validated fingerprint kernel input evidence')
  let value
  try { value = JSON.parse(readFileSync(path, 'utf8')) }
  catch { fail('invalid fingerprint kernel input evidence') }
  if (typeof value !== 'object' || value === null || value.schemaVersion !== 1
    || value.platform !== platform || value.arch !== arch
    || !validEvidenceDescriptor(value.input) || !validEvidenceDescriptor(value.staged)
    || value.input.version !== value.staged.version
    || value.input.executableSha256 !== value.staged.executableSha256
    || value.input.licenseSha256 !== value.staged.licenseSha256) {
    fail('fingerprint kernel input evidence does not match the target')
  }
  return value
}

function compareInputEvidence(actual, evidence, label) {
  for (const field of ['version', 'executableSha256', 'licenseSha256']) {
    if (actual[field] !== evidence.input[field]) fail(`${label}.${field} differs from the validated external input`)
  }
  for (const field of ['executable', 'license', 'treeSha256']) {
    if (actual[field] !== evidence.staged[field]) fail(`${label}.${field} differs from the validated staging`)
  }
}

/**
 * Recheck the complete packaged tree after signing; only verified code files may gain signature bytes.
 * @param {string} resourcesDir Packaged resources directory.
 * @param {'win32' | 'darwin'} platform Target platform.
 * @param {'x64' | 'arm64'} arch Target architecture.
 * @param {string} expectedRoot Validated pre-signing staging directory.
 * @param {ReadonlyMap<string, string> | undefined} signedCodeSha256 App-relative PE paths mapped to the exact signature-verified SHA-256; required on Windows for changed code.
 * @param {((input: { path: string, sha256: string, bytes: Buffer }) => Promise<void>) | undefined} verifyMacOSCode Verifies changed Mach-O code with the release signature; required on macOS for changed code.
 * @returns Final kernel identity, including the signed executable and tree digests.
 */
export async function verifySignedPackagedDesktopFingerprintKernel(resourcesDir, platform, arch, expectedRoot, signedCodeSha256, verifyMacOSCode) {
  const signedCode = signedCodeSha256 === undefined ? undefined : new Map(
    [...signedCodeSha256].map(([path, digest]) => [portable(path), digest]),
  )
  const input = validatedInputEvidence(expectedRoot, platform, arch)
  const expected = await inspectDesktopFingerprintKernel(expectedRoot, platform, arch, true)
  compareInputEvidence(expected, input, 'staging')
  const packagedRoot = join(resourcesDir, 'kernels')
  const actual = await inspectDesktopFingerprintKernel(packagedRoot, platform, arch)
  if (actual.version !== expected.version || actual.executable !== expected.executable
    || actual.license !== expected.license || actual.licenseSha256 !== expected.licenseSha256) {
    fail('signed packaged kernel identity differs from the validated input')
  }
  const sidecar = readKernelManifest(packagedRoot)
  for (const field of ['version', 'executable', 'license', 'licenseSha256']) {
    if (sidecar[field] !== expected[field]) fail(`signed packaged ${KERNEL_MANIFEST}.${field} differs from the validated input`)
  }
  const expectedEntries = new Map(inventory(expectedRoot).map(entry => [entry.path, entry]))
  const packagedEntries = inventory(packagedRoot)
  if (packagedEntries.length !== expectedEntries.size) fail('signed packaged kernel tree differs from the validated input')
  for (const entry of packagedEntries) {
    const before = expectedEntries.get(entry.path)
    if (before === undefined || before.kind !== entry.kind || before.executable !== entry.executable
      || (entry.kind === 'symlink' && before.target !== entry.target)) {
      fail('signed packaged kernel tree differs from the validated input')
    }
    if (entry.kind !== 'file') continue
    const changed = before.size !== entry.size
      || await sha256(join(expectedRoot, entry.path)) !== await sha256(join(packagedRoot, entry.path))
    if (!changed) continue
    if (platform === 'win32') {
      const path = join(packagedRoot, entry.path)
      const bytes = readFileSync(path)
      const actualSha256 = createHash('sha256').update(bytes).digest('hex')
      const pe = bytes.length >= 64 ? bytes.readUInt32LE(60) : -1
      const code = bytes.length >= 64 && bytes.readUInt16LE(0) === 0x5a4d
        && pe >= 0 && pe + 26 <= bytes.length && bytes.readUInt32LE(pe) === 0x00004550
        && bytes.readUInt16LE(pe + 4) === 0x8664 && bytes.readUInt16LE(pe + 24) === 0x20b
      const approvedSha256 = signedCode?.get(`resources/${portable(join(relative(resourcesDir, path)))}`)
      if (!code || approvedSha256 === undefined || !/^[a-f0-9]{64}$/u.test(approvedSha256)
        || approvedSha256 !== actualSha256) {
        fail('signed packaged kernel tree differs outside verified Windows code signatures')
      }
    } else {
      const path = join(packagedRoot, entry.path)
      const bytes = readFileSync(path)
      validateDesktopFingerprintMachOCode(bytes, entry.path, arch)
      const actualSha256 = createHash('sha256').update(bytes).digest('hex')
      if (verifyMacOSCode === undefined) fail('signed macOS kernel code requires release signature verification')
      await verifyMacOSCode({ path, sha256: actualSha256, bytes })
      if (await sha256(path) !== actualSha256) fail(`signed macOS kernel code changed during signature verification: ${entry.path}`)
    }
  }
  return actual
}

/**
 * Verify that electron-builder copied the complete validated kernel into installed resources.
 * @param {string} resourcesDir Packaged resources directory.
 * @param {'win32' | 'darwin'} platform Target platform.
 * @param {string} expectedRoot Validated target-owned staging directory.
 * @returns Identity of the packaged kernel.
 */
export async function verifyPackagedDesktopFingerprintKernel(resourcesDir, platform, arch, expectedRoot) {
  const input = validatedInputEvidence(expectedRoot, platform, arch)
  const expected = await inspectDesktopFingerprintKernel(expectedRoot, platform, arch, true)
  compareInputEvidence(expected, input, 'staging')
  const actual = await inspectDesktopFingerprintKernel(join(resourcesDir, 'kernels'), platform, arch, true)
  compareInputEvidence(actual, input, 'packaged resources/kernels')
  return actual
}

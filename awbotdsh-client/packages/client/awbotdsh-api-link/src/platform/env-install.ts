import { execFile, spawn } from 'node:child_process'
import { open, chmod, copyFile, cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { dshHome, prependInstalledTools, toolsDir } from './env-probe.js'
import { strOf } from '../narrow.js'


const exec = promisify(execFile)
const MAX_DOWNLOAD = 600 * 1024 * 1024

export interface InstallResult {
  id: string
  path: string
  version: string
  detail: string
}

async function download(url: string, destination: string, signal: AbortSignal): Promise<void> {
  const response = await fetch(url, { signal, redirect: 'follow', cache: 'no-store' })
  if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）：${url}`)
  const length = Number(response.headers.get('content-length') || 0)
  if (length > MAX_DOWNLOAD) throw new Error(`安装包超过 600MB：${url}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength > MAX_DOWNLOAD) throw new Error(`安装包超过 600MB：${url}`)
  await writeFile(destination, bytes)
}

/** 流式下载大安装包：Ollama 安装器约 1GB，不能整包读进内存。 */
async function downloadStreaming(url: string, destination: string, signal: AbortSignal, maxBytes: number): Promise<void> {
  const response = await fetch(url, { signal, redirect: 'follow', cache: 'no-store' })
  if (!response.ok || !response.body) throw new Error(`下载失败（HTTP ${response.status}）：${url}`)
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > maxBytes) throw new Error(`安装包超过 ${Math.round(maxBytes / 1024 ** 3)}GB：${url}`)
  const handle = await open(destination, 'w')
  try {
    let total = 0
    for await (const chunk of response.body) {
      const bytes = chunk as Uint8Array
      total += bytes.byteLength
      if (total > maxBytes) throw new Error(`安装包超过 ${Math.round(maxBytes / 1024 ** 3)}GB：${url}`)
      await handle.write(bytes)
    }
  } finally {
    await handle.close()
  }
}

async function extract(archive: string, directory: string): Promise<void> {
  await mkdir(directory, { recursive: true })
  try {
    await exec('tar', ['-xf', archive, '-C', directory], { windowsHide: true, timeout: 180_000 })
  } catch (error) {
    throw new Error(`解压失败（需要系统 tar）：${error instanceof Error ? error.message : String(error)}`)
  }
}

async function findFile(root: string, name: string): Promise<string> {
  const entries = await readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      const nested = await findFile(path, name).catch(() => '')
      if (nested) return nested
    } else if (entry.name.toLowerCase() === name.toLowerCase()) {
      return path
    }
  }
  return ''
}

async function versionOf(command: string, args: string[]): Promise<string> {
  const result = await exec(command, args, { windowsHide: true, timeout: 20_000 }).catch(() => ({ stdout: '', stderr: '' }))
  return strOf(result.stdout || result.stderr).split(/\r?\n/).find(Boolean)?.trim().slice(0, 120) || ''
}

async function installArchive(id: 'node' | 'ffmpeg' | 'uv', signal: AbortSignal): Promise<InstallResult> {
  if (process.platform !== 'win32') {
    throw new Error('当前平台暂不支持一键安装；请在系统中安装后重新检测')
  }
  const target = join(toolsDir(), id)
  const temp = join(dshHome(), 'awbotdsh-link', 'downloads', `${id}-${Date.now()}`)
  const archive = join(temp, `${id}.zip`)
  await mkdir(temp, { recursive: true })
  try {
    const url = id === 'node'
      ? 'https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip'
      : id === 'uv'
        ? 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip'
        : 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip'
    await download(url, archive, signal)
    await extract(archive, temp)
    await rm(target, { recursive: true, force: true })
    await mkdir(target, { recursive: true })
    if (id === 'ffmpeg') {
      const ffmpeg = await findFile(temp, 'ffmpeg.exe')
      const ffprobe = await findFile(temp, 'ffprobe.exe')
      if (!ffmpeg || !ffprobe) throw new Error('FFmpeg 安装包里没有 ffmpeg.exe / ffprobe.exe')
      await copyFile(ffmpeg, join(target, 'ffmpeg.exe'))
      await copyFile(ffprobe, join(target, 'ffprobe.exe'))
      const license = await findFile(temp, 'LICENSE.txt')
      if (license) await copyFile(license, join(target, 'FFMPEG-LICENSE.txt'))
    } else {
      const name = id === 'node' ? 'node.exe' : 'uv.exe'
      const found = await findFile(temp, name)
      if (!found) throw new Error(`${id} 安装包里没有 ${name}`)
      await copyFile(found, join(target, name))
    }
    prependInstalledTools()
    const command = join(target, id === 'node' ? 'node.exe' : id === 'uv' ? 'uv.exe' : 'ffmpeg.exe')
    const version = await versionOf(command, id === 'ffmpeg' ? ['-version'] : ['--version'])
    return { id, path: command, version, detail: `${id} 已安装到 ${target}` }
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function installPython(signal: AbortSignal): Promise<InstallResult> {
  let uv = join(toolsDir(), 'uv', 'uv.exe')
  try {
    await stat(uv)
  } catch {
    await installArchive('uv', signal)
  }
  uv = join(toolsDir(), 'uv', 'uv.exe')
  prependInstalledTools()
  const result = await exec(uv, ['python', 'install', '3.12'], {
    windowsHide: true,
    timeout: 10 * 60_000,
    env: {
      ...process.env,
      PATH: [join(toolsDir(), 'uv'), join(toolsDir(), 'node'), process.env.PATH || ''].filter(Boolean).join(';'),
    },
  })
  const find = await exec(uv, ['python', 'find', '3.12'], { windowsHide: true, timeout: 30_000 }).catch(() => ({ stdout: '' }))
  const path = strOf(find.stdout).trim().split(/\r?\n/)[0] || ''
  return { id: 'python', path, version: strOf(result.stdout).trim().slice(0, 160), detail: 'Python 3.12 已由 uv 安装' }
}

async function installHyperframes(signal: AbortSignal): Promise<InstallResult> {
  if (process.platform !== 'win32') throw new Error('当前平台暂不支持一键安装 HyperFrames')
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath || ''
  let source = ''
  for (const candidate of [
    process.env.AWBOTDSH_HYPERFRAMES_DIR || '',
    resources ? join(resources, 'hyperframes-renderer') : '',
  ]) {
    if (candidate && await stat(join(candidate, 'package.json')).then(info => info.isFile()).catch(() => false)) {
      source = candidate
      break
    }
  }
  if (!source) throw new Error('没有找到随包 HyperFrames 资源：请重新安装客户端')
  const target = join(dshHome(), 'awbotdsh-media', 'hyperframes-renderer')
  if (source === target) {
    const producer = join(target, 'node_modules', '@hyperframes', 'producer', 'package.json')
    if (!await stat(producer).then(info => info.isFile()).catch(() => false)) throw new Error('HyperFrames 资源不完整：请重新安装客户端')
    return { id: 'hyperframes', path: target, version: '', detail: 'HyperFrames 已就绪' }
  }
  signal.throwIfAborted()
  await rm(target, { recursive: true, force: true })
  await cp(source, target, { recursive: true, force: true })
  const producer = join(target, 'node_modules', '@hyperframes', 'producer', 'package.json')
  const installed = await stat(producer).then(info => info.isFile()).catch(() => false)
  if (!installed) throw new Error('HyperFrames 资源不完整：缺少 @hyperframes/producer，请重新安装客户端')
  return {
    id: 'hyperframes',
    path: target,
    version: '',
    detail: 'HyperFrames 已安装到 ' + target,
  }
}

async function installYtDlp(signal: AbortSignal): Promise<InstallResult> {
  const target = join(toolsDir(), 'yt-dlp')
  const binary = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'
  const remote = process.platform === 'win32' ? 'yt-dlp.exe' : process.platform === 'darwin' ? 'yt-dlp_macos' : 'yt-dlp_linux'
  const temp = join(dshHome(), 'awbotdsh-link', 'downloads', `yt-dlp-${Date.now()}`)
  await mkdir(temp, { recursive: true })
  try {
    const downloadPath = join(temp, remote)
    await download(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${remote}`, downloadPath, signal)
    await rm(target, { recursive: true, force: true })
    await mkdir(target, { recursive: true })
    const command = join(target, binary)
    await copyFile(downloadPath, command)
    if (process.platform !== 'win32') await chmod(command, 0o755)
    prependInstalledTools()
    const version = await versionOf(command, ['--version'])
    return { id: 'yt-dlp', path: command, version: version.slice(0, 120), detail: `yt-dlp 已安装到 ${target}` }
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** 安装最新版 Ollama（Windows 官方安装器），随后拉起本机服务。 */
async function installOllama(signal: AbortSignal): Promise<InstallResult> {
  if (process.platform !== 'win32') {
    throw new Error('一键安装 Ollama 目前仅支持 Windows；请从 https://ollama.com/download 安装后重新检测')
  }
  const temp = join(dshHome(), 'awbotdsh-link', 'downloads', `ollama-${Date.now()}`)
  const setup = join(temp, 'OllamaSetup.exe')
  await mkdir(temp, { recursive: true })
  try {
    await downloadStreaming('https://ollama.com/download/OllamaSetup.exe', setup, signal, 2 * 1024 ** 3)
    await exec(setup, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], {
      windowsHide: true,
      timeout: 15 * 60_000,
    })
    const directory = join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama')
    const binary = join(directory, 'ollama.exe')
    if (!await stat(binary).then(info => info.isFile()).catch(() => false)) {
      throw new Error('Ollama 安装完成但未找到 ollama.exe：请手动打开 Ollama 后再重新检测')
    }
    spawn(binary, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    const version = await versionOf(binary, ['--version'])
    return { id: 'ollama', path: binary, version, detail: `Ollama 已安装到 ${directory}` }
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined)
  }
}

export async function installTool(id: string, signal: AbortSignal): Promise<InstallResult> {
  if (id === 'node' || id === 'ffmpeg' || id === 'uv') return installArchive(id, signal)
  if (id === 'python') return installPython(signal)
  if (id === 'hyperframes') return installHyperframes(signal)
  if (id === 'yt-dlp') return installYtDlp(signal)
  if (id === 'ollama') return installOllama(signal)
  throw new Error(`没有一键安装器：${id}`)
}

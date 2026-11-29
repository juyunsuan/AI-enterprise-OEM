import { execFile, type ChildProcess } from 'node:child_process'

const SAFE_ENV_NAMES = new Set([
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'HOME', 'USERPROFILE',
  'APPDATA', 'LOCALAPPDATA', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'PYTHONUTF8', 'PYTHONIOENCODING',
  'UV_CACHE_DIR', 'UV_PYTHON', 'UV_PROJECT_ENVIRONMENT', 'VIRTUAL_ENV', 'CONDA_PREFIX',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'DSH_HOME',
])

/** Build a child environment without inheriting unrelated Host credentials. */
export function backendEnvironment(overrides: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && SAFE_ENV_NAMES.has(name.toUpperCase())) env[name] = value
  }
  return { ...env, ...overrides }
}

function signalTree(child: ChildProcess, force: boolean): void {
  if (child.pid === undefined) return
  if (process.platform === 'win32') {
    const args = ['/pid', String(child.pid), '/T']
    if (force) args.push('/F')
    execFile('taskkill', args, { windowsHide: true }, () => {})
    return
  }
  try {
    process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') child.kill(force ? 'SIGKILL' : 'SIGTERM')
  }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** Terminate an owned process tree and reject unless the child actually exits. */
export async function terminateChildTree(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return
  const exited = new Promise<void>(resolve => child.once('close', () => resolve()))
  signalTree(child, process.platform === 'win32')
  const graceful = await Promise.race([exited.then(() => true), delay(3000).then(() => false)])
  if (!graceful) {
    signalTree(child, true)
    await Promise.race([
      exited,
      delay(3000).then(() => { throw new Error('后端子进程未能在强制终止后退出') }),
    ])
  }
}

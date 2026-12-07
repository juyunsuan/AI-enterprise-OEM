// 宿主机 Docker 升级助手：只做两件事——上报心跳、把 API 写好的任务交给 upgrade-runner。
// 它运行在独立容器里，持有 Docker socket 与宿主机仓库挂载，因此 api/web 被重建时它不受影响。
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';

const updateDir = process.env.UPGRADE_AGENT_UPDATE_DIR || '/app/update';
const hostDir = process.env.UPGRADE_AGENT_HOST_DIR || '/host-app';
const composeFiles = String(
  process.env.UPGRADE_AGENT_COMPOSE_FILES || resolve(hostDir, 'docker-compose.yml'),
)
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);
const project = process.env.UPGRADE_AGENT_PROJECT || 'oem-enterprise';
const services = String(process.env.UPGRADE_AGENT_SERVICES || 'api web')
  .split(/\s+/)
  .map((item) => item.trim())
  .filter(Boolean);
const strategy = process.env.UPGRADE_AGENT_STRATEGY || 'build';
const healthUrl =
  process.env.UPGRADE_AGENT_HEALTH_URL || 'http://api:1690/health/ready';
const runnerPath =
  process.env.UPGRADE_AGENT_RUNNER ||
  resolve(hostDir, 'scripts/upgrade-runner.mjs');
const jobsDir = resolve(updateDir, 'jobs');
const heartbeatFile = resolve(updateDir, 'docker-agent.json');

// Docker secrets：runner 需要 DATABASE_URL，可由 DATABASE_URL_FILE 注入。
const databaseUrlFile = String(process.env.DATABASE_URL_FILE || '').trim();
if (!process.env.DATABASE_URL && databaseUrlFile) {
  try {
    process.env.DATABASE_URL = readFileSync(databaseUrlFile, 'utf8').trim();
  } catch {
    // 心跳会通过 tools/disk 状态暴露问题；这里不阻塞进程启动
  }
}

let busyJob = null;
let running = false;
let dockerCache = { at: 0, ok: false };

function commandAvailable(command, args) {
  try {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true,
    });
    return !result.error && result.status === 0;
  } catch {
    return false;
  }
}

function dockerAvailable() {
  if (Date.now() - dockerCache.at < 60_000) return dockerCache.ok;
  const ok =
    commandAvailable('docker', ['version']) &&
    commandAvailable('docker', ['compose', 'version']);
  dockerCache = { at: Date.now(), ok };
  return ok;
}

function databaseDialect() {
  const raw = String(process.env.DATABASE_URL || '').trim();
  try {
    const url = new URL(raw);
    return url.protocol.startsWith('postgres') ? 'postgresql' : 'mysql';
  } catch {
    return 'mysql';
  }
}

function toolsReport() {
  const dialect = databaseDialect();
  const dump = dialect === 'postgresql' ? 'pg_dump' : 'mysqldump';
  const restore = dialect === 'postgresql' ? 'pg_restore' : 'mysql';
  const dumpAvailable = commandAvailable(dump, ['--version']);
  const restoreAvailable = commandAvailable(restore, ['--version']);
  const archiveAvailable = commandAvailable('tar', ['--version']);
  return {
    dump,
    restore,
    archive: 'tar',
    available: dumpAvailable && archiveAvailable,
    dumpAvailable,
    archiveAvailable,
    restoreAvailable,
    dialect,
  };
}

function diskFreeBytes() {
  try {
    const stats = statfsSync(updateDir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return 0;
  }
}

function atomicWrite(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

function writeHeartbeat() {
  const docker = dockerAvailable();
  const tools = toolsReport();
  const message = !docker
    ? '宿主机 Docker / Compose 不可用，请确认 socket 已挂载'
    : !existsSync(hostDir)
      ? `宿主机项目目录不存在：${hostDir}`
      : !existsSync(runnerPath)
        ? `升级执行器不存在：${runnerPath}`
        : '';
  try {
    mkdirSync(updateDir, { recursive: true });
    atomicWrite(
      heartbeatFile,
      `${JSON.stringify(
        {
          at: new Date().toISOString(),
          pid: process.pid,
          hostDir,
          composeFiles,
          project,
          services,
          strategy,
          healthUrl,
          runner: runnerPath,
          docker,
          tools,
          diskFreeBytes: diskFreeBytes(),
          busyJob,
          message,
        },
        null,
        2,
      )}\n`,
    );
  } catch (error) {
    console.error(`[upgrade-agent] 心跳写入失败：${error.message}`);
  }
}

function appendLog(jobDir, line) {
  try {
    writeFileSync(
      resolve(jobDir, 'job.log'),
      `[docker-agent] ${new Date().toISOString()} ${line}\n`,
      { flag: 'a', mode: 0o600 },
    );
  } catch {
    // 日志失败不影响任务
  }
}

function markFailed(jobDir, message) {
  const stateFile = resolve(jobDir, 'state.json');
  try {
    const state = existsSync(stateFile)
      ? JSON.parse(readFileSync(stateFile, 'utf8'))
      : { steps: [] };
    if (['SUCCESS', 'FAILED', 'CANCELLED', 'ROLLED_BACK'].includes(state.status))
      return;
    state.status = 'FAILED';
    state.error = String(message).slice(0, 1000);
    state.finishedAt = new Date().toISOString();
    for (const step of state.steps || []) {
      if (step.status === 'RUNNING') {
        step.status = 'FAILED';
        step.message = state.error;
        step.finishedAt = state.finishedAt;
      }
    }
    atomicWrite(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  } catch {
    // 状态文件不可写时只能写日志
  }
  appendLog(jobDir, message);
}

function hasRequest(jobDir) {
  return (
    existsSync(resolve(jobDir, 'docker-request')) &&
    !existsSync(resolve(jobDir, 'docker-running'))
  );
}

function findJob() {
  let entries = [];
  try {
    entries = readdirSync(jobsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => resolve(jobsDir, entry.name));
  } catch {
    return null;
  }
  for (const jobDir of entries) {
    const runningFile = resolve(jobDir, 'docker-running');
    if (existsSync(runningFile)) {
      let status = '';
      try {
        status = String(
          JSON.parse(readFileSync(resolve(jobDir, 'state.json'), 'utf8'))
            .status || '',
        );
      } catch {
        status = '';
      }
      const stale = Date.now() - statSync(runningFile).mtimeMs > 2 * 3600_000;
      if (stale) {
        markFailed(jobDir, '升级助手重启或任务超时，未收到执行器结果');
        rmSync(runningFile, { force: true });
      } else if (
        ['SUCCESS', 'FAILED', 'CANCELLED', 'ROLLED_BACK'].includes(status)
      ) {
        rmSync(runningFile, { force: true });
      }
      continue;
    }
    if (!hasRequest(jobDir)) continue;
    const jobFile = resolve(jobDir, 'job.json');
    if (!existsSync(jobFile)) continue;
    try {
      const job = JSON.parse(readFileSync(jobFile, 'utf8'));
      if (job.deployment?.mode !== 'docker') continue;
      return { jobDir, jobId: Number(job.jobId) || null };
    } catch {
      continue;
    }
  }
  return null;
}

async function runJob(jobDir) {
  const requestFile = resolve(jobDir, 'docker-request');
  const runningFile = resolve(jobDir, 'docker-running');
  atomicWrite(
    runningFile,
    `${JSON.stringify({ startedAt: new Date().toISOString(), pid: process.pid })}\n`,
  );
  rmSync(requestFile, { force: true });
  appendLog(jobDir, '升级助手已接管任务');
  try {
    await new Promise((resolvePromise, reject) => {
      const child = spawn(process.execPath, [runnerPath, jobDir], {
        cwd: hostDir,
        env: process.env,
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr = `${stderr}${chunk.toString('utf8')}`.slice(-20_000);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolvePromise();
        else
          reject(
            new Error(
              `升级执行器退出码 ${code}${stderr ? `：${stderr.slice(-800)}` : ''}`,
            ),
          );
      });
    });
  } catch (error) {
    markFailed(jobDir, error instanceof Error ? error.message : '升级执行失败');
  } finally {
    rmSync(runningFile, { force: true });
  }
}

function tick() {
  if (running) return;
  const next = findJob();
  if (!next) return;
  running = true;
  busyJob = next.jobId;
  writeHeartbeat();
  runJob(next.jobDir).finally(() => {
    running = false;
    busyJob = null;
    writeHeartbeat();
  });
}

mkdirSync(jobsDir, { recursive: true });
mkdirSync(updateDir, { recursive: true });
writeHeartbeat();
setInterval(writeHeartbeat, 5_000);
setInterval(tick, 2_000);
tick();

process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
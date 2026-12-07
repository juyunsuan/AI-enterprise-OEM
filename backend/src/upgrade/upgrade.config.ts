import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

export type UpgradeDeploymentMode =
  'dev' | 'pm2' | 'systemd' | 'command' | 'docker';

export type UpgradeToolReport = {
  dump: string;
  restore: string;
  archive: string;
  available: boolean;
  dumpAvailable: boolean;
  archiveAvailable: boolean;
  dialect: 'mysql' | 'postgresql';
};

export type DockerAgentStatus = {
  available: boolean;
  at: string;
  hostDir: string;
  composeFiles: string[];
  project: string;
  services: string[];
  strategy: string;
  healthUrl: string;
  busyJob: number | null;
  message: string;
  tools: UpgradeToolReport;
  diskFreeBytes: number;
};

export type UpgradeDeployment = {
  mode: UpgradeDeploymentMode;
  autoRestart: boolean;
  hostUpgradeRequired: boolean;
  hostCommand: string;
  dockerAgent?: DockerAgentStatus;
};

const EMPTY_TOOLS: UpgradeToolReport = {
  dump: '',
  restore: '',
  archive: '',
  available: false,
  dumpAvailable: false,
  archiveAvailable: false,
  dialect: 'mysql',
};

/** 固定为本项目开源仓库；公开仓库不需要 Token。 */
export const UPGRADE_GITHUB_REPO =
  process.env.UPGRADE_GITHUB_REPO || 'liujh0729-jpg/AI-enterprise-OEM';
export const UPGRADE_GITHUB_TOKEN = process.env.UPGRADE_GITHUB_TOKEN || '';
/** 自动更新拉取的分支；不接受请求体指定，避免任意 ref 注入。 */
export const UPGRADE_GITHUB_BRANCH =
  process.env.UPGRADE_GITHUB_BRANCH || 'main';
export const UPGRADE_DIR_NAME = 'update';
export const UPGRADE_PACKAGE_MAX_BYTES = 512 * 1024 * 1024;
export const UPGRADE_EXTRACT_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const UPGRADE_ARCHIVE_MAX_ENTRIES = 200_000;

export function installDir() {
  return resolve(process.env.UPGRADE_INSTALL_DIR || defaultInstallDir());
}

function defaultInstallDir() {
  const cwd = process.cwd();
  return basename(cwd) === 'backend' ? resolve(cwd, '..') : cwd;
}

export function updateDir() {
  return resolve(
    process.env.UPGRADE_DIR || resolve(installDir(), UPGRADE_DIR_NAME),
  );
}

export function jobsDir() {
  return resolve(updateDir(), 'jobs');
}

export function packagesDir() {
  return resolve(updateDir(), 'packages');
}

export function sourcesDir() {
  return resolve(updateDir(), 'sources');
}

export function backupsDir() {
  return resolve(updateDir(), 'backups');
}

export function runnerScript() {
  return resolve(installDir(), 'scripts/upgrade-runner.mjs');
}

export function deploymentMode(): UpgradeDeploymentMode {
  const configured = String(
    process.env.UPGRADE_RESTART_MODE || '',
  ).toLowerCase();
  if (
    configured === 'dev' ||
    configured === 'pm2' ||
    configured === 'systemd' ||
    configured === 'command' ||
    configured === 'docker'
  ) {
    return configured;
  }
  if (existsSync('/.dockerenv') || process.env.DOCKER_CONTAINER === '1') {
    return 'docker';
  }
  return 'dev';
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseTools(raw: unknown): UpgradeToolReport {
  const value =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    dump: asText(value.dump),
    restore: asText(value.restore),
    archive: asText(value.archive),
    available: value.available === true,
    dumpAvailable: value.dumpAvailable === true,
    archiveAvailable: value.archiveAvailable === true,
    dialect: value.dialect === 'postgresql' ? 'postgresql' : 'mysql',
  };
}

/**
 * 宿主机 upgrade-agent 的心跳：由独立容器写入共享 update 目录。
 * 心跳超过 30 秒即视为不可用，页面继续回退到宿主机命令提示。
 */
export function dockerAgentStatus(): DockerAgentStatus {
  const file = resolve(updateDir(), 'docker-agent.json');
  const unavailable = (message: string): DockerAgentStatus => ({
    available: false,
    at: '',
    hostDir: '',
    composeFiles: [],
    project: '',
    services: [],
    strategy: 'build',
    healthUrl: '',
    busyJob: null,
    message,
    tools: EMPTY_TOOLS,
    diskFreeBytes: 0,
  });
  if (!existsSync(file)) {
    return unavailable('未检测到 Docker 升级助手，请按页面提示启用');
  }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<
      string,
      unknown
    >;
    const at = asText(raw.at);
    const fresh = Date.parse(at) > Date.now() - 30_000;
    const docker = raw.docker === true;
    const message = asText(raw.message);
    const hostDir = asText(raw.hostDir);
    const composeFiles = Array.isArray(raw.composeFiles)
      ? raw.composeFiles.map((item) => asText(item)).filter(Boolean)
      : [];
    const services = Array.isArray(raw.services)
      ? raw.services.map((item) => asText(item)).filter(Boolean)
      : [];
    const available =
      fresh &&
      docker &&
      !message &&
      Boolean(hostDir) &&
      composeFiles.length > 0;
    return {
      available,
      at,
      hostDir,
      composeFiles,
      project: asText(raw.project),
      services,
      strategy: asText(raw.strategy) || 'build',
      healthUrl: asText(raw.healthUrl),
      busyJob: Number.isInteger(raw.busyJob) ? Number(raw.busyJob) : null,
      message:
        message ||
        (!fresh
          ? 'Docker 升级助手心跳已过期'
          : !docker
            ? '宿主机 Docker / Compose 不可用'
            : available
              ? ''
              : 'Docker 升级助手状态异常'),
      tools: parseTools(raw.tools),
      diskFreeBytes: Number(raw.diskFreeBytes) || 0,
    };
  } catch {
    return unavailable('Docker 升级助手状态文件损坏');
  }
}

function dockerSetupCommand() {
  const hostDir = String(process.env.UPGRADE_HOST_DIR || '').trim();
  return `cd "${hostDir || '<项目目录>'}" && docker compose --profile upgrade up -d`;
}

export function deployment(): UpgradeDeployment {
  const mode = deploymentMode();
  const agent = mode === 'docker' ? dockerAgentStatus() : null;
  const oneClick = Boolean(agent?.available);
  return {
    mode,
    autoRestart: mode !== 'docker' || oneClick,
    hostUpgradeRequired: mode === 'docker' && !oneClick,
    hostCommand: mode === 'docker' && !oneClick ? dockerSetupCommand() : '',
    ...(agent ? { dockerAgent: agent } : {}),
  };
}

/** Docker 一键升级：把 runner 放进宿主机 upgrade-agent，使用宿主机路径与 compose 命令。 */
export function dockerRunnerDeployment(agent: DockerAgentStatus) {
  return {
    mode: 'docker' as const,
    hostDir: agent.hostDir,
    composeFiles: agent.composeFiles.join(','),
    project: agent.project,
    services: agent.services,
    strategy: agent.strategy,
    healthUrl: agent.healthUrl,
    apiService: agent.services[0] || 'api',
    apiPort: Number(process.env.PORT || 1690),
    webPort: Number(process.env.WEB_PORT || 15890),
  };
}

/** runner 执行重启时用的端口/命令参数，全部来自环境变量，不接受请求体输入。 */
export function runnerDeploymentConfig() {
  return {
    mode: deploymentMode(),
    apiPort: Number(process.env.PORT || 1690),
    webPort: Number(process.env.WEB_PORT || 15890),
    systemdUnits:
      process.env.UPGRADE_SYSTEMD_UNITS ||
      'aiworkin-enterprise-api aiworkin-enterprise-web',
    stopCommand: process.env.UPGRADE_STOP_COMMAND || '',
    startCommand: process.env.UPGRADE_START_COMMAND || '',
    healthUrl:
      process.env.UPGRADE_HEALTH_URL ||
      `http://127.0.0.1:${Number(process.env.PORT || 1690)}/health/ready`,
  };
}

/**
 * Windows 下 PATH 里的 tar 常是 Git Bash 的 GNU tar，会把 `E:\...` 当成远端主机；
 * 必须显式使用系统自带的 bsdtar。其他平台沿用 PATH 中的 tar。
 */
export function archiveCommand() {
  if (process.platform !== 'win32') return 'tar';
  return resolve(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'tar.exe',
  );
}

export function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'aiworkin-enterprise-upgrade',
  };
  if (UPGRADE_GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${UPGRADE_GITHUB_TOKEN}`;
  }
  return headers;
}

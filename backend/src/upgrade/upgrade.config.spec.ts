import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { deployment, dockerAgentStatus } from './upgrade.config';

describe('Docker 升级助手检测', () => {
  const previous = {
    dir: process.env.UPGRADE_DIR,
    mode: process.env.UPGRADE_RESTART_MODE,
    host: process.env.UPGRADE_HOST_DIR,
  };
  let dir = '';

  beforeEach(() => {
    dir = mkdtempSync(resolve(tmpdir(), 'upgrade-agent-'));
    process.env.UPGRADE_DIR = dir;
    process.env.UPGRADE_RESTART_MODE = 'docker';
    process.env.UPGRADE_HOST_DIR = '/opt/aiworkin';
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    for (const [key, value] of [
      ['UPGRADE_DIR', previous.dir],
      ['UPGRADE_RESTART_MODE', previous.mode],
      ['UPGRADE_HOST_DIR', previous.host],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('没有心跳时回退到宿主机命令', () => {
    const value = deployment();
    expect(value.mode).toBe('docker');
    expect(value.hostUpgradeRequired).toBe(true);
    expect(value.hostCommand).toContain('--profile upgrade');
    expect(dockerAgentStatus().available).toBe(false);
  });

  it('心跳新鲜且 Docker 可用时开启一键升级', () => {
    writeFileSync(
      resolve(dir, 'docker-agent.json'),
      JSON.stringify({
        at: new Date().toISOString(),
        hostDir: '/host-app',
        composeFiles: ['/host-app/docker-compose.yml'],
        project: 'oem-enterprise',
        services: ['api', 'web'],
        strategy: 'build',
        healthUrl: 'http://api:1690/health/ready',
        docker: true,
        busyJob: null,
        message: '',
        tools: {
          dump: 'mysqldump',
          restore: 'mysql',
          archive: 'tar',
          available: true,
          dumpAvailable: true,
          archiveAvailable: true,
          dialect: 'mysql',
        },
        diskFreeBytes: 8 * 1024 * 1024 * 1024,
      }),
    );
    const agent = dockerAgentStatus();
    expect(agent.available).toBe(true);
    expect(agent.hostDir).toBe('/host-app');
    const value = deployment();
    expect(value.hostUpgradeRequired).toBe(false);
    expect(value.autoRestart).toBe(true);
    expect(value.dockerAgent?.available).toBe(true);
  });

  it('心跳过期或 Docker 不可用时仍视为不可用', () => {
    writeFileSync(
      resolve(dir, 'docker-agent.json'),
      JSON.stringify({
        at: new Date(Date.now() - 60_000).toISOString(),
        hostDir: '/host-app',
        composeFiles: ['/host-app/docker-compose.yml'],
        services: ['api', 'web'],
        docker: true,
        message: '',
      }),
    );
    expect(dockerAgentStatus().available).toBe(false);
    expect(deployment().hostUpgradeRequired).toBe(true);
  });
});

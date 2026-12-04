// 建表与客户端生成的唯一实现：
//   - MySQL      ：按 prisma/migrations 迁移历史执行 `migrate deploy`；
//   - PostgreSQL ：由 schema.prisma 派生 schema.postgres.prisma 后 `db push`。
// 安装、开发迁移、生产迁移、隔离测试都走这里，避免出现「PG 库配 MySQL 迁移」这类错配。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectDialect } from './database-dialect.mjs';

const scriptsDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function prismaBin(backendDir) {
  const local = resolve(backendDir, 'node_modules/prisma/build/index.js');
  if (existsSync(local)) return local;
  return resolve(scriptsDir, '../node_modules/prisma/build/index.js');
}

function redact(text) {
  return String(text || '').replace(/(?:postgres(?:ql)?|mysql):\/\/\S+/g, '[DATABASE_URL REDACTED]');
}

function run(command, args, options) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env,
    encoding: 'utf8',
    timeout: options.timeoutMs || 600_000,
  });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  if (output) options.log(redact(output).trimEnd());
  if (result.error || result.status !== 0) {
    const detail = redact(result.error?.message || '').trim();
    throw new Error(`${options.label || command} 失败${result.status ? `（退出码 ${result.status}）` : ''}${detail ? `：${detail}` : ''}`);
  }
}

/**
 * 把 schema 应用到目标库。
 * @param {object} options
 * @param {string} options.backendDir backend 目录（含 prisma/）
 * @param {NodeJS.ProcessEnv} options.env 含 DATABASE_URL / DB_PROVIDER 的环境
 * @param {boolean} [options.generate] 建表后是否重新生成 Prisma Client（切换方言或隔离测试时必须）
 * @param {(line: string) => void} [options.log]
 * @returns {'mysql' | 'postgres'}
 */
export function applySchema({ backendDir, env, generate = false, log = (line) => console.log(line) }) {
  const dialect = detectDialect(env);
  const prisma = prismaBin(backendDir);
  const base = { cwd: backendDir, env, log };
  if (dialect === 'postgres') {
    run(process.execPath, [resolve(scriptsDir, 'gen-prisma-schema.mjs')], {
      ...base,
      label: '派生 PostgreSQL schema',
    });
    run(process.execPath, [prisma, 'db', 'push', '--schema', 'prisma/schema.postgres.prisma', '--skip-generate'], {
      ...base,
      label: 'PostgreSQL db push',
    });
    if (generate) {
      run(process.execPath, [prisma, 'generate', '--schema', 'prisma/schema.postgres.prisma'], {
        ...base,
        label: '生成 PostgreSQL Prisma Client',
      });
    }
    return dialect;
  }
  run(process.execPath, [prisma, 'migrate', 'deploy'], base);
  if (generate) {
    run(process.execPath, [prisma, 'generate'], {
      ...base,
      label: '生成 MySQL Prisma Client',
    });
  }
  return dialect;
}

/**
 * 隔离测试结束后按 backend/.env 恢复本机默认方言的 Prisma Client，
 * 避免跑完 PG 测试后本地 MySQL 开发读到 PG 客户端。
 */
export function restoreClientFromEnv({ backendDir, log = (line) => console.log(line) }) {
  const env = { ...process.env };
  delete env.DATABASE_URL;
  delete env.DB_PROVIDER;
  run(process.execPath, [resolve(scriptsDir, 'prisma-generate-auto.mjs')], {
    cwd: backendDir,
    env,
    log,
    label: '恢复默认方言 Prisma Client',
  });
}

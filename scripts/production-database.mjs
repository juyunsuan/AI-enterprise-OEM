import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadEnvironment, redact } from './lib/enterprise-environment.mjs';
import { parseDatabaseUrl } from './lib/database-dialect.mjs';
import { applySchema } from './lib/schema-deploy.mjs';

export function verifyBackup(file, target, now = Date.now()) {
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const age = now - Date.parse(manifest.createdAt);
  if (!Number.isFinite(age) || age < 0 || age > 24 * 3600_000) throw new Error('迁移前必须提供最近 24 小时的生产备份');
  if (Object.keys(target).some(key => manifest.target?.[key] !== target[key])) throw new Error('备份目标与当前生产库不一致');
  // Windows 无 POSIX 权限位，只校验路径；POSIX 上仍强制 600。
  const modeOk = (path) => process.platform === 'win32' || (statSync(path).mode & 0o777) === 0o600;
  if (!isAbsolute(manifest.archive || '') || !modeOk(file) || !modeOk(manifest.archive)) {
    throw new Error('备份及清单必须为绝对路径且权限为 600');
  }
  const data = readFileSync(manifest.archive);
  if (!data.length || data.length !== manifest.bytes || createHash('sha256').update(data).digest('hex') !== manifest.sha256) throw new Error('生产备份大小或 SHA-256 校验失败');
  return manifest;
}

function readHead(file, bytes = 4096) {
  const fd = openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const read = readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, read).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

function verifyMysqlDump(file) {
  const head = readHead(file);
  if (!/MySQL dump|CREATE DATABASE/i.test(head)) throw new Error('备份文件不是有效的 MySQL 导出');
}

function toolPath(dir, name) {
  return dir ? resolve(dir, name) : name;
}

function runTool(command, args, { env, stdoutFd, timeout = 120_000 }) {
  const result = stdoutFd === undefined
    ? spawnSync(command, args, { env, encoding: 'utf8', timeout })
    : spawnSync(command, args, { env, timeout, stdio: ['ignore', stdoutFd, 'pipe'], encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    const detail = redact(result.error?.message || result.stderr || '', env).slice(-2000);
    throw new Error(`${command.split(/[\\/]/).at(-1)} 执行失败${detail ? `：${detail}` : ''}`);
  }
  return result.stdout || '';
}

export function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    environment: { type: 'string', default: 'production' }, 'env-file': { type: 'string' },
    'backend-dir': { type: 'string' }, 'backup-dir': { type: 'string' }, 'backup-manifest': { type: 'string' },
    'pg-bin': { type: 'string' }, 'mysql-bin': { type: 'string' },
  } });
  const [action = 'check'] = positionals;
  if (positionals.length > 1 || !['check', 'backup', 'migrate'].includes(action)) throw new Error('只支持 check、backup、migrate');
  if (action !== 'check' && values.environment !== 'production') throw new Error('备份和部署迁移入口仅用于生产');
  const backendDir = resolve(values['backend-dir'] || new URL('../backend', import.meta.url).pathname);
  const { env, target, files } = loadEnvironment({ environment: values.environment, backendDir, envFile: values['env-file'] });
  console.log(JSON.stringify({ environment: values.environment, target, files }));
  if (action === 'check') return;
  if (action === 'backup' && (!values['backup-dir'] || !isAbsolute(values['backup-dir']))) throw new Error('必须指定绝对路径 --backup-dir');
  if (action === 'migrate' && !values['backup-manifest']) throw new Error('生产迁移必须指定 --backup-manifest；禁止无备份迁移');
  const verifiedBackup = action === 'migrate' ? verifyBackup(resolve(values['backup-manifest']), target) : null;

  const connection = parseDatabaseUrl(env.DATABASE_URL);
  const isPostgres = target.dialect === 'postgres';
  const toolDir = isPostgres ? values['pg-bin'] : values['mysql-bin'];
  const tool = name => toolPath(toolDir, name);

  let toolEnv;
  if (isPostgres) {
    toolEnv = { ...env, PGHOST: target.host, PGPORT: String(target.port), PGDATABASE: target.database,
      PGUSER: connection.username, PGPASSWORD: connection.password, PGCONNECT_TIMEOUT: '10',
      PGOPTIONS: '-c statement_timeout=60000 -c lock_timeout=10000 -c default_transaction_read_only=on' };
    // Never let libpq inherited settings redirect a protected operation.
    for (const key of ['PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE']) delete toolEnv[key];
  } else {
    toolEnv = { ...env, MYSQL_PWD: connection.password };
  }
  const mysqlArgs = isPostgres ? [] : [
    `--host=${target.host}`, `--port=${target.port}`, `--user=${connection.username}`,
    '--default-character-set=utf8mb4', '--batch', '--skip-column-names',
  ];

  // 1) 连接身份必须与配置一致，避免环境文件中混入另一套库。
  if (isPostgres) {
    const schema = target.schema.replaceAll("'", "''");
    const identity = JSON.parse(runTool(tool('psql'), ['-XAt', '--no-password', '-v', 'ON_ERROR_STOP=1', '-c',
      `SELECT json_build_object('database',current_database(),'role',current_user,'port',inet_server_port(),'schemaExists',EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='${schema}'));`], { env: toolEnv }));
    if (identity.database !== target.database || identity.role !== connection.username || Number(identity.port) !== Number(target.port)) throw new Error('生产数据库实际身份与配置不一致');
    if (action === 'backup' && identity.schemaExists !== true) throw new Error('生产库目标 schema 尚未创建，无法备份');
  } else {
    const output = runTool(tool('mysql'), [...mysqlArgs, '-e', 'SELECT DATABASE(), CURRENT_USER(), @@port;', target.database], { env: toolEnv });
    const [database, currentUser, port] = output.trim().split('\t');
    if (database !== target.database || currentUser.split('@')[0] !== connection.username || Number(port) !== Number(target.port)) {
      throw new Error('生产数据库实际身份与配置不一致');
    }
  }

  if (action === 'backup') {
    if (!values['backup-dir'] || !isAbsolute(values['backup-dir'])) throw new Error('必须指定绝对路径 --backup-dir');
    mkdirSync(values['backup-dir'], { recursive: true, mode: 0o700 });
    if (statSync(values['backup-dir']).mode & 0o077) throw new Error('备份目录不得允许其他用户访问');
    const ext = isPostgres ? 'dump' : 'sql';
    const archive = resolve(values['backup-dir'], `${target.database}_${new Date().toISOString().replace(/[:.]/g, '-')}_${randomUUID()}.${ext}`);
    const descriptor = openSync(archive, 'wx', 0o600);
    try {
      if (isPostgres) {
        runTool(tool('pg_dump'), ['--format=custom', `--schema=${target.schema}`, '--no-password'], { env: toolEnv, stdoutFd: descriptor, timeout: 1_800_000 });
      } else {
        runTool(tool('mysqldump'), [
          `--host=${target.host}`, `--port=${target.port}`, `--user=${connection.username}`,
          '--single-transaction', '--quick', '--routines', '--triggers', '--events',
          '--hex-blob', '--no-tablespaces', '--default-character-set=utf8mb4', '--databases', target.database,
        ], { env: toolEnv, stdoutFd: descriptor, timeout: 1_800_000 });
      }
    } finally {
      closeSync(descriptor);
    }
    if (isPostgres) runTool(tool('pg_restore'), ['--list', archive], { env: toolEnv });
    else verifyMysqlDump(archive);
    const data = readFileSync(archive);
    const manifest = { createdAt: new Date().toISOString(), dialect: target.dialect, target, archive, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
    const file = `${archive}.json`;
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ backupManifest: file, bytes: manifest.bytes, sha256: manifest.sha256 }));
    return;
  }

  // 2) 迁移前再次确认备份可读；随后按方言应用 schema。
  if (isPostgres) runTool(tool('pg_restore'), ['--list', verifiedBackup.archive], { env: toolEnv });
  else verifyMysqlDump(verifiedBackup.archive);
  applySchema({ backendDir, env, generate: true, log: (line) => process.stdout.write(`${redact(line, env)}\n`) });
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  try { main(); } catch (error) { console.error(redact(error.message, process.env)); process.exitCode = 1; }
}

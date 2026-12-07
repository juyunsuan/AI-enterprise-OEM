import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { loadEnvironment, redact } from './lib/enterprise-environment.mjs';
import { applySchema } from './lib/schema-deploy.mjs';

// Docker secrets：数据库连接串可由 DATABASE_URL_FILE / MIGRATION_DATABASE_URL_FILE 注入。
// MIGRATION_DATABASE_URL 允许迁移使用独立账号，运行时账号可以只保留 DML 权限。
const migrationUrlFile = String(
  process.env.MIGRATION_DATABASE_URL_FILE || '',
).trim();
if (migrationUrlFile) {
  process.env.MIGRATION_DATABASE_URL = readFileSync(
    migrationUrlFile,
    'utf8',
  ).trim();
}
if (process.env.MIGRATION_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.MIGRATION_DATABASE_URL;
}
const databaseUrlFile = String(process.env.DATABASE_URL_FILE || '').trim();
if (!process.env.DATABASE_URL && databaseUrlFile) {
  process.env.DATABASE_URL = readFileSync(databaseUrlFile, 'utf8').trim();
}

// `new URL(...).pathname` yields `/E:/...` on Windows and `resolve()` turns it into `E:\E:\...`.
const backendDir = resolve(fileURLToPath(new URL('../backend', import.meta.url)));
const DEV_ENV_FILES = ['.env.development.local', '.env.development', '.env.local', '.env'];

function isolatedTestEnv() {
  const database = new URL(process.env.DATABASE_URL);
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || database.hostname !== '127.0.0.1' || database.port !== '5432'
    || !/^\/(?:enterprise_migration_\d+_\d+|enterprise_page_audit_\d+_\d+|aipdd_enterprise_(?:geo|identity|page_audit)_test_[A-Za-z0-9_]+)$/.test(database.pathname)
    || ['host', 'hostaddr', 'port', 'user', 'password', 'dbname', 'options'].some(key => database.searchParams.has(key))
    || (database.searchParams.has('schema') && (database.searchParams.getAll('schema').length !== 1 || database.searchParams.get('schema') !== 'public'))) {
    throw new Error('隔离迁移只允许本机专用一次性测试库');
  }
  return process.env;
}

function developmentEnv() {
  const marker = ['.env.production.local', '.env.production', '.env']
    .map(name => resolve(backendDir, name))
    .filter(existsSync)
    .map(file => parseEnv(readFileSync(file, 'utf8')))
    .find(values => values.ENTERPRISE_ENV === 'production') || {};
  if (process.env.NODE_ENV === 'production' || process.env.ENTERPRISE_ENV === 'production' || marker.ENTERPRISE_ENV === 'production') {
    throw new Error('生产迁移必须使用 pnpm production:migrate，并指定生产环境文件和生产备份清单');
  }
  const hasFile = DEV_ENV_FILES.some(name => existsSync(resolve(backendDir, name)));
  if (hasFile) return loadEnvironment({ environment: 'development', backendDir }).env;
  // 容器/CI 常用进程环境直接提供连接串且不落 .env 文件。
  if (!process.env.DATABASE_URL) throw new Error('缺少 DATABASE_URL，且未找到开发环境文件');
  return { ...process.env, ENTERPRISE_ENV: 'development', NODE_ENV: 'development' };
}

try {
  const env = process.env.ISOLATED_TEST === '1' ? isolatedTestEnv() : developmentEnv();
  // 建表与客户端必须同方言：容器/CI 常在启动时才拿到真实 DATABASE_URL。
  applySchema({
    backendDir,
    env,
    generate: true,
    log: line => process.stdout.write(`${redact(line, env)}\n`),
  });
} catch (error) {
  console.error(redact(error.message, process.env));
  process.exitCode = 1;
}

import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import {
  dialectFromUrl,
  normalizeDialect,
  parseDatabaseUrl,
} from './database-dialect.mjs';

// 目标库名称只用来隔离生产/开发误连，不绑定具体主机：MySQL 与 PostgreSQL 都适用。
const DEV_DATABASE_NAME = /(^|[^a-z0-9])(test|testing|dev|development|staging|sandbox|local)([^a-z0-9]|$)/i;
const PROD_DATABASE_NAME = /(^|[^a-z0-9])(prod|production|live|release)([^a-z0-9]|$)/i;
const RESERVED_DATABASES = new Set([
  'mysql', 'information_schema', 'performance_schema', 'sys',
  'postgres', 'template0', 'template1',
]);
// 这些查询参数可以改写连接目标，即使 URL 的 host/db 看起来正确也要拒绝。
const TARGET_OVERRIDE_KEYS = ['host', 'hostaddr', 'port', 'user', 'password', 'dbname', 'options'];
const SAFE_SCHEMA = /^[A-Za-z_][A-Za-z0-9_$]*$/;

function assertPlaceholderFree(connection, rawUrl, environment) {
  if (!connection.username) throw new Error('DATABASE_URL 缺少用户名');
  if (environment === 'production') {
    if (!connection.password) throw new Error('数据库密码未配置');
    if (/^(?:change-me|replace[-_]|please-change)/i.test(connection.password)) {
      throw new Error('数据库密码未配置或仍为示例占位值');
    }
  }
  if (RESERVED_DATABASES.has(connection.database)) {
    throw new Error('DATABASE_URL 指向了系统库或不存在的业务库');
  }
  const url = new URL(rawUrl);
  for (const key of TARGET_OVERRIDE_KEYS) {
    if (url.searchParams.has(key)) throw new Error('DATABASE_URL 不允许通过查询参数覆盖数据库目标或连接选项');
  }
}

/**
 * 校验并解析目标库：开发与生产都允许 MySQL / PostgreSQL，
 * 只用库名标记（*_test / *_prod 等）阻止把迁移打到另一套环境的库上。
 */
export function databaseTarget(value, environment) {
  if (!dialectFromUrl(value)) throw new Error('DATABASE_URL 只支持 mysql:// 或 postgresql://');
  let connection;
  try {
    connection = parseDatabaseUrl(value);
  } catch {
    throw new Error('DATABASE_URL 无效；不输出连接串');
  }
  assertPlaceholderFree(connection, value, environment);
  const url = new URL(value);
  if (connection.dialect === 'postgres') {
    const schemas = url.searchParams.getAll('schema');
    if (schemas.length > 1) throw new Error('DATABASE_URL 的 schema 只能出现一次');
    if (schemas.length === 1 && (!SAFE_SCHEMA.test(schemas[0]) || ['pg_catalog', 'information_schema'].includes(schemas[0]))) {
      throw new Error('DATABASE_URL 的 schema 非法');
    }
  } else if (url.searchParams.has('schema')) {
    throw new Error('MySQL 连接串不支持 schema 查询参数');
  }
  if (environment === 'production' && DEV_DATABASE_NAME.test(connection.database)) {
    throw new Error('生产环境不允许连接测试/开发库');
  }
  if (environment === 'development' && PROD_DATABASE_NAME.test(connection.database)) {
    throw new Error('开发环境不允许连接生产库');
  }
  return {
    dialect: connection.dialect,
    host: connection.host,
    port: connection.port,
    database: connection.database,
    schema: connection.schema,
  };
}

function assertProviderPair(values, label) {
  const explicit = values.DB_PROVIDER ? normalizeDialect(values.DB_PROVIDER) : null;
  if (values.DB_PROVIDER && !explicit) throw new Error(`${label}的 DB_PROVIDER 只支持 mysql / postgres`);
  if (explicit && values.DATABASE_URL) {
    const fromUrl = dialectFromUrl(values.DATABASE_URL);
    if (fromUrl && fromUrl !== explicit) throw new Error(`${label}的 DB_PROVIDER 与 DATABASE_URL 协议不一致`);
  }
}

export function loadEnvironment({ environment, backendDir, envFile, inherited = process.env }) {
  if (!['development', 'production'].includes(environment)) throw new Error('必须明确选择 development 或 production');
  const production = environment === 'production';
  const candidates = production
    ? ['.env.production.local', '.env.production']
    : ['.env.development.local', '.env.development', '.env.local', '.env'];
  const selected = envFile ? [resolve(envFile)] : candidates.map(name => resolve(backendDir, name)).filter(existsSync);
  if (!selected.length) throw new Error('缺少所选环境文件；生产禁止回退到开发 .env');
  let fileValues = {};
  for (const file of selected) {
    // Windows 没有 POSIX 权限位（chmod 只映射只读位），生产部署按平台文档用 ACL 控权；
    // 在 POSIX 上仍强制 600，避免生产密钥文件被同组/其他用户读取。
    if (production && process.platform !== 'win32' && (statSync(file).mode & 0o777) !== 0o600) {
      throw new Error('生产环境文件权限必须为 600');
    }
    const values = parseEnv(readFileSync(file, 'utf8'));
    assertProviderPair(values, file);
    fileValues = { ...values, ...fileValues };
  }
  if (fileValues.ENTERPRISE_ENV !== environment) throw new Error('ENTERPRISE_ENV 与所选环境不一致');
  if (fileValues.NODE_ENV && fileValues.NODE_ENV !== environment) throw new Error('环境文件 NODE_ENV 与所选环境不一致');
  if (inherited.ENTERPRISE_ENV && inherited.ENTERPRISE_ENV !== environment) throw new Error('进程 ENTERPRISE_ENV 与所选环境不一致');
  if (production && inherited.DATABASE_URL && inherited.DATABASE_URL !== fileValues.DATABASE_URL) {
    throw new Error('进程 DATABASE_URL 与生产环境文件不同，拒绝隐藏覆盖');
  }
  const env = { ...fileValues, ...inherited, NODE_ENV: environment, ENTERPRISE_ENV: environment };
  assertProviderPair(env, '环境变量');
  const target = databaseTarget(env.DATABASE_URL, environment);
  if (production) {
    if (env.DEV_AUTO_LOGIN !== 'false') throw new Error('生产必须显式配置 DEV_AUTO_LOGIN=false');
    for (const key of ['JWT_SECRET', 'EXTERNAL_CRED_KEY']) {
      if (!env[key]?.trim() || /^REPLACE_/i.test(env[key])) throw new Error(`${key} 缺失或仍为生产模板占位值`);
      if (inherited[key] && fileValues[key] && inherited[key] !== fileValues[key]) throw new Error(`${key} 存在隐藏的进程覆盖`);
    }
    // The deployed application's dotenv order must resolve to this same target.
    for (const name of ['.env.production.local', '.env.production', '.env.local', '.env']) {
      const file = resolve(backendDir, name);
      if (!existsSync(file)) continue;
      const values = parseEnv(readFileSync(file, 'utf8'));
      if (values.DATABASE_URL && values.DATABASE_URL !== env.DATABASE_URL) throw new Error(`${name} 存在不同数据库连接，拒绝生产部署`);
      if (values.ENTERPRISE_ENV && values.ENTERPRISE_ENV !== 'production') throw new Error(`${name} 标记为开发环境，拒绝生产部署`);
    }
  }
  return { env, target, files: selected };
}

export function redact(text, env) {
  let result = String(text);
  for (const [key, value] of Object.entries(env)) {
    if (value && /DATABASE_URL|PASSWORD|SECRET|TOKEN|(?:^|_)KEY$/.test(key)) result = result.split(value).join('[REDACTED]');
  }
  return result.replace(/(?:postgres(?:ql)?|mysql):\/\/[^\s"']+/g, '[DATABASE_URL REDACTED]');
}

// Prisma Client 生成（方言自适应）：供 backend 的 postinstall 调用。
// 读环境变量或 backend 下按优先级排列的 env 文件（.env.production.local → .env.production
// → .env.local → .env）里的 DB_PROVIDER / DATABASE_URL 判定方言：
//   - PostgreSQL：先由 gen-prisma-schema.mjs 派生 schema.postgres.prisma，再 --schema 生成；
//   - MySQL（默认，含无配置的全新克隆）：按默认 schema.prisma 生成。
// 目的：避免 PG 部署在每次 pnpm install / 生产构建时被默认（MySQL）schema 覆盖客户端。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dialectFromUrl, normalizeDialect } from './lib/database-dialect.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const backendDir = resolve(rootDir, 'backend');
const prismaBin = resolve(backendDir, 'node_modules/prisma/build/index.js');
const genScript = resolve(rootDir, 'scripts/gen-prisma-schema.mjs');
const production = process.env.NODE_ENV === 'production' || process.env.ENTERPRISE_ENV === 'production';
// 与 loadEnvironment 对齐：生产只读生产文件；本地优先开发文件，仅在缺省时回落到生产文件。
const envFiles = (production
  ? ['.env.production.local', '.env.production', '.env.local', '.env']
  : ['.env.development.local', '.env.development', '.env.local', '.env', '.env.production.local', '.env.production'])
  .map(name => resolve(backendDir, name));

function readEnvKey(text, key) {
  const m = text.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return m ? m[1].trim() : '';
}

function readFileConfig() {
  const found = { DB_PROVIDER: '', DATABASE_URL: '' };
  for (const file of envFiles) {
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const key of Object.keys(found)) {
      if (!found[key]) found[key] = readEnvKey(text, key);
    }
  }
  return found;
}

const fileConfig = readFileConfig();
const rawProvider = process.env.DB_PROVIDER || fileConfig.DB_PROVIDER;
const provider = normalizeDialect(rawProvider);
if (rawProvider && !provider) {
  console.error('DB_PROVIDER 只支持 mysql / postgres，拒绝生成方言不明的 Prisma Client');
  process.exit(1);
}
const url = process.env.DATABASE_URL || fileConfig.DATABASE_URL;
const fromUrl = dialectFromUrl(url);
if (provider && fromUrl && provider !== fromUrl) {
  console.error('DB_PROVIDER 与 DATABASE_URL 协议不一致，拒绝生成可能错方言的 Prisma Client');
  process.exit(1);
}
const dialect = provider || fromUrl || 'mysql';
const childEnv = { ...process.env, DB_PROVIDER: dialect };
if (url) childEnv.DATABASE_URL = url;

function runPrisma(args) {
  const result = spawnSync(process.execPath, [prismaBin, ...args], {
    cwd: backendDir,
    env: childEnv,
    encoding: 'utf8',
    timeout: 600_000,
  });
  const out = `${result.stdout || ''}${result.stderr || ''}`;
  process.stdout.write(out.replace(/(?:postgres(?:ql)?|mysql):\/\/\S+/g, '[DATABASE_URL REDACTED]'));
  if (result.status !== 0) {
    process.stderr.write(`prisma ${args.join(' ')} 失败（退出码 ${result.status}）\n`);
    process.exit(result.status ?? 1);
  }
}

if (dialect === 'postgres') {
  const gen = spawnSync(process.execPath, [genScript], { cwd: backendDir, stdio: 'inherit' });
  if (gen.status !== 0) {
    process.stderr.write('生成 schema.postgres.prisma 失败\n');
    process.exit(gen.status ?? 1);
  }
  runPrisma(['generate', '--schema', 'prisma/schema.postgres.prisma']);
} else {
  runPrisma(['generate']);
}

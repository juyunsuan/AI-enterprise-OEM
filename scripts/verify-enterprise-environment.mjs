import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { databaseTarget, loadEnvironment } from './lib/enterprise-environment.mjs';
import { main, verifyBackup } from './production-database.mjs';

const password = 'synthetic-test-password';
const pgProductionUrl = `postgresql://app_prod:${password}@db.example.com:5432/enterprise_prod?schema=public`;
const pgDevelopmentUrl = `postgresql://app_dev:${password}@127.0.0.1:5432/enterprise_dev?schema=public`;
const mysqlProductionUrl = `mysql://app_prod:${password}@db.example.com:3306/enterprise_prod`;
const mysqlDevelopmentUrl = `mysql://app_dev:${password}@127.0.0.1:3306/enterprise_dev`;
const productionValues = `ENTERPRISE_ENV=production\nNODE_ENV=production\nDB_PROVIDER=postgres\nDATABASE_URL=${pgProductionUrl}\nDEV_AUTO_LOGIN=false\nJWT_SECRET=synthetic-signing-key\nEXTERNAL_CRED_KEY=synthetic-credential-key\n`;

function fixture(t, values = productionValues) {
  const base = process.env.ENTERPRISE_TEMP_DIR || tmpdir();
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, 'enterprise-env-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, '.env.production');
  writeFileSync(file, values, { mode: 0o600 });
  return { root, file, load: (overrides = {}) => loadEnvironment({ environment: 'production', backendDir: root, inherited: {}, ...overrides }) };
}

test('production accepts both MySQL and PostgreSQL targets', () => {
  assert.deepEqual(databaseTarget(pgProductionUrl, 'production'), {
    dialect: 'postgres', host: 'db.example.com', port: '5432', database: 'enterprise_prod', schema: 'public',
  });
  assert.deepEqual(databaseTarget(mysqlProductionUrl, 'production'), {
    dialect: 'mysql', host: 'db.example.com', port: '3306', database: 'enterprise_prod', schema: null,
  });
  assert.deepEqual(databaseTarget(pgDevelopmentUrl, 'development'), {
    dialect: 'postgres', host: '127.0.0.1', port: '5432', database: 'enterprise_dev', schema: 'public',
  });
  assert.deepEqual(databaseTarget(mysqlDevelopmentUrl, 'development'), {
    dialect: 'mysql', host: '127.0.0.1', port: '3306', database: 'enterprise_dev', schema: null,
  });
});

test('environment names and URL shape fail closed for both dialects', () => {
  const invalidProduction = [
    pgDevelopmentUrl,
    mysqlDevelopmentUrl,
    pgProductionUrl.replace('enterprise_prod', 'enterprise_test'),
    pgProductionUrl.replace('?schema=public', '?schema=public&schema=public'),
    pgProductionUrl.replace('?schema=public', '?schema=../escape'),
    pgProductionUrl + '&host=127.0.0.1',
    pgProductionUrl.replace(password, 'REPLACE_WITH_PASSWORD'),
    pgProductionUrl.replace(`:${password}@`, '@'),
    'postgresql://app_prod:secret@db.example.com:5432/postgres',
    mysqlProductionUrl + '?schema=public',
    'http://db.example.com/enterprise_prod',
  ];
  for (const value of invalidProduction) assert.throws(() => databaseTarget(value, 'production'));
  assert.throws(() => databaseTarget(pgProductionUrl, 'development'), /生产库/);
  assert.throws(() => databaseTarget(mysqlProductionUrl, 'development'), /生产库/);
});

test('DB_PROVIDER must agree with the connection protocol', t => {
  const { file, load } = fixture(t);
  assert.equal(load().target.dialect, 'postgres');
  for (const values of [
    productionValues.replace('DB_PROVIDER=postgres', 'DB_PROVIDER=mysql'),
    productionValues.replace('DB_PROVIDER=postgres', 'DB_PROVIDER=oracle'),
  ]) {
    writeFileSync(file, values);
    assert.throws(load, /DB_PROVIDER/);
  }
  writeFileSync(file, productionValues.replace('DB_PROVIDER=postgres', 'DB_PROVIDER=').replace(pgProductionUrl, mysqlProductionUrl));
  assert.equal(load().target.dialect, 'mysql');
});

test('production requires a production file and never falls back to .env', t => {
  const { root, file, load } = fixture(t);
  rmSync(file);
  writeFileSync(join(root, '.env'), productionValues, { mode: 0o600 });
  assert.throws(load, /禁止回退/);
});

test('environment identity, permissions, auto login and key placeholders fail closed', t => {
  const { file, load } = fixture(t);
  assert.equal(load().env.NODE_ENV, 'production');
  for (const values of [
    productionValues.replace('ENTERPRISE_ENV=production', 'ENTERPRISE_ENV=development'),
    productionValues.replace('DEV_AUTO_LOGIN=false', 'DEV_AUTO_LOGIN=true'),
    productionValues.replace('NODE_ENV=production', 'NODE_ENV=development'),
    productionValues.replace('synthetic-signing-key', 'REPLACE_WITH_JWT'),
    productionValues.replace('EXTERNAL_CRED_KEY=synthetic-credential-key', ''),
  ]) {
    writeFileSync(file, values);
    assert.throws(load);
  }
  // Windows 没有 POSIX 权限位，600 约束只在 POSIX 上成立。
  if (process.platform !== 'win32') {
    writeFileSync(file, productionValues);
    chmodSync(file, 0o644);
    assert.throws(load, /600/);
  }
});

test('production rejects inherited database or key overrides', t => {
  const { load } = fixture(t);
  assert.throws(() => load({ inherited: { DATABASE_URL: pgDevelopmentUrl } }), /隐藏覆盖/);
  assert.throws(() => load({ inherited: { JWT_SECRET: 'different-key' } }), /隐藏/);
  assert.throws(() => load({ inherited: { ENTERPRISE_ENV: 'development' } }), /不一致/);
  assert.throws(() => load({ inherited: { DEV_AUTO_LOGIN: 'true' } }), /DEV_AUTO_LOGIN/);
});

test('existing configured keys are preserved without rotating them during database separation', t => {
  const { file, load } = fixture(t);
  writeFileSync(file, productionValues.replace('synthetic-signing-key', 'changed-by-existing-identity-service'));
  assert.equal(load().env.JWT_SECRET, 'changed-by-existing-identity-service');
});

test('dotenv override files cannot redirect the deployed app', t => {
  const { root, load } = fixture(t);
  for (const name of ['.env', '.env.local', '.env.production.local']) {
    const file = join(root, name);
    writeFileSync(file, `DATABASE_URL=${pgDevelopmentUrl}\n`, { mode: 0o600 });
    assert.throws(load, /生产|development|production/);
    rmSync(file);
  }
});

test('valid check and missing-backup migration do not connect to any database', t => {
  const { root, file } = fixture(t);
  t.mock.method(console, 'log', () => {});
  main(['check', '--backend-dir', root, '--env-file', file]);
  assert.throws(() => main(['migrate', '--backend-dir', root, '--env-file', file]), /backup-manifest/);
});

test('backup manifests are bound to dialect, target, age, permissions and content', t => {
  const { root } = fixture(t);
  const target = databaseTarget(pgProductionUrl, 'production');
  const archive = join(root, 'enterprise_prod.dump');
  const file = `${archive}.json`;
  const bytes = Buffer.from('synthetic archive used only to test checksum validation');
  writeFileSync(archive, bytes, { mode: 0o600 });
  const manifest = { target, archive, createdAt: new Date().toISOString(), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const save = value => writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  save(manifest);
  assert.equal(verifyBackup(file, target).archive, archive);
  save({ ...manifest, target: { ...target, database: 'enterprise_dev' } });
  assert.throws(() => verifyBackup(file, target), /目标/);
  save({ ...manifest, target: { ...target, dialect: 'mysql' } });
  assert.throws(() => verifyBackup(file, target), /目标/);
  save({ ...manifest, createdAt: '2000-01-01T00:00:00Z' });
  assert.throws(() => verifyBackup(file, target), /24/);
  save({ ...manifest, sha256: 'incorrect' });
  assert.throws(() => verifyBackup(file, target), /SHA-256/);
  save(manifest);
  if (process.platform !== 'win32') {
    chmodSync(archive, 0o644);
    assert.throws(() => verifyBackup(file, target), /600/);
  }
});

function mockPrisma(root) {
  const record = join(root, 'prisma-invocations.log');
  const dir = join(root, 'node_modules/prisma/build');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.js'), `const fs=require('node:fs');fs.appendFileSync(${JSON.stringify(record)},JSON.stringify(process.argv.slice(2))+'\\n');`);
  return record;
}

function mockTool(dir, name, body) {
  writeFileSync(join(dir, name), `#!${process.execPath}\n${body}\n`, { mode: 0o700 });
}

// Windows 不能直接执行带 shebang 的无扩展名脚本，这段编排由 Linux CI 覆盖。
test('PostgreSQL backup and migration use pg tools plus the derived schema', { skip: process.platform === 'win32' && 'POSIX 进程编排测试，Windows 本地跳过' }, t => {
  const { root, file } = fixture(t);
  t.mock.method(console, 'log', () => {});
  const tools = join(root, 'tools');
  mkdirSync(tools);
  const identity = JSON.stringify({ database: 'enterprise_prod', role: 'app_prod', port: 5432, schemaExists: true });
  mockTool(tools, 'psql', `process.stdout.write(${JSON.stringify(identity)});`);
  mockTool(tools, 'pg_dump', `process.stdout.write('simulated postgres archive');`);
  mockTool(tools, 'pg_restore', `process.stdout.write('simulated archive listing');`);
  const record = mockPrisma(root);
  const backupDir = join(root, 'backups');
  main(['backup', '--backend-dir', root, '--env-file', file, '--backup-dir', backupDir, '--pg-bin', tools]);
  const manifest = join(backupDir, readdirSync(backupDir).find(name => name.endsWith('.json')));
  main(['migrate', '--backend-dir', root, '--env-file', file, '--backup-manifest', manifest, '--pg-bin', tools]);
  const calls = readFileSync(record, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.ok(calls.some(args => args.join(' ') === 'db push --schema prisma/schema.postgres.prisma --skip-generate'));
  assert.ok(calls.some(args => args.join(' ') === 'generate --schema prisma/schema.postgres.prisma'));
});

test('MySQL backup and migration use mysql tools plus the migration history', { skip: process.platform === 'win32' && 'POSIX 进程编排测试，Windows 本地跳过' }, t => {
  const { root, file } = fixture(t, productionValues
    .replace('DB_PROVIDER=postgres', 'DB_PROVIDER=mysql')
    .replace(pgProductionUrl, mysqlProductionUrl));
  t.mock.method(console, 'log', () => {});
  const tools = join(root, 'tools');
  mkdirSync(tools);
  mockTool(tools, 'mysql', `process.stdout.write('enterprise_prod\\tapp_prod@localhost\\t3306\\n');`);
  mockTool(tools, 'mysqldump', `process.stdout.write('-- MySQL dump 10.13\\nCREATE DATABASE /*!32312 IF NOT EXISTS*/ enterprise_prod;\\n');`);
  const record = mockPrisma(root);
  const backupDir = join(root, 'backups');
  main(['backup', '--backend-dir', root, '--env-file', file, '--backup-dir', backupDir, '--mysql-bin', tools]);
  const manifest = join(backupDir, readdirSync(backupDir).find(name => name.endsWith('.json')));
  main(['migrate', '--backend-dir', root, '--env-file', file, '--backup-manifest', manifest, '--mysql-bin', tools]);
  const calls = readFileSync(record, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.ok(calls.some(args => args.join(' ') === 'migrate deploy'));
  assert.ok(calls.some(args => args.join(' ') === 'generate'));
});

test('production wrapper refuses the child command when given development config', t => {
  const { root, file } = fixture(t);
  writeFileSync(file, productionValues.replace(pgProductionUrl, pgDevelopmentUrl));
  const sentinel = join(root, 'command-started');
  const result = spawnSync(process.execPath, [resolve('scripts/run-with-environment.mjs'), '--environment', 'production', '--backend-dir', root, '--env-file', file, '--', process.execPath, '-e', `require('node:fs').writeFileSync(${JSON.stringify(sentinel)}, 'started')`], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(sentinel), false);
  assert.equal(result.stderr.includes(password), false);
  assert.equal(result.stderr.includes('postgresql://'), false);
});

test('bare production migrations and remote isolated-test bypass are rejected before Prisma starts', () => {
  for (const extra of [
    { NODE_ENV: 'production' },
    { ISOLATED_TEST: '1', DATABASE_URL: pgProductionUrl },
    { ISOLATED_TEST: '1', DATABASE_URL: 'postgresql://127.0.0.1:5432/enterprise_migration_123_456?host=db.example.com' },
    { ISOLATED_TEST: '1', DATABASE_URL: 'mysql://127.0.0.1:3306/enterprise_migration_123_456' },
  ]) {
    const result = spawnSync(process.execPath, [resolve('scripts/prisma-migrate-deploy.mjs')], { env: { PATH: process.env.PATH, ...extra }, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /生产迁移|隔离迁移/);
    assert.equal(result.stderr.includes(password), false);
  }
});

test('production example templates contain no usable database password', () => {
  const template = readFileSync('backend/.env.production.example', 'utf8');
  assert.match(template, /ENTERPRISE_ENV=production/);
  const value = template.match(/^DATABASE_URL=(.+)$/m)[1];
  const url = new URL(value);
  assert.match(url.protocol, /^(?:mysql|postgres|postgresql):$/);
  assert.match(decodeURIComponent(url.password), /^REPLACE_/i);
  // 占位口令必须在触达生产库前被拒绝；开发环境允许本地无密码库。
  assert.throws(() => databaseTarget(value, 'production'), /占位/);
  assert.doesNotThrow(() => databaseTarget(value, 'development'));
});

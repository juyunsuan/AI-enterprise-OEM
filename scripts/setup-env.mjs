// 生成 Docker 部署用的根目录 .env（非敏感）与 secrets/（根凭据）。
// 用法：pnpm setup:env          已存在时拒绝覆盖
//       pnpm setup:env --force  覆盖前请先备份
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
const envFile = resolve(root, '.env');
const secretsDir = resolve(root, 'secrets');
const force = process.argv.includes('--force');

if (!force && (existsSync(envFile) || existsSync(secretsDir))) {
  console.error(
    `已存在 ${envFile} 或 ${secretsDir}，未覆盖。需要重新生成请先备份，再运行 pnpm setup:env --force`,
  );
  process.exit(1);
}

const secret = (bytes = 32) => randomBytes(bytes).toString('base64url');
const adminPassword = secret(18);
const mysqlPassword = secret();
const databaseUrl = `mysql://enterprise:${mysqlPassword}@mysql:3306/enterprise`;

mkdirSync(secretsDir, { recursive: true, mode: 0o700 });
const secrets = {
  mysql_root_password: secret(),
  mysql_password: mysqlPassword,
  database_url: databaseUrl,
  jwt_secret: secret(48),
  external_cred_key: secret(48),
  admin_password: adminPassword,
  awbot_remote_internal_secret: secret(32),
};
for (const [name, value] of Object.entries(secrets)) {
  writeFileSync(resolve(secretsDir, name), `${value}\n`, { mode: 0o600 });
}

const envLines = [
  '# 由 pnpm setup:env 生成；不要提交到 Git，不要发到聊天或日志。',
  '# 根密钥在 ./secrets/（Docker secrets 文件）；这里只放非敏感部署参数。',
  'ENTERPRISE_ENV=development',
  'MYSQL_DATABASE=enterprise',
  'MYSQL_USER=enterprise',
  'ADMIN_USERNAME=admin',
  '',
];
writeFileSync(envFile, envLines.join('\n'), { mode: 0o600 });

console.log(`已生成 ${envFile} 与 ${secretsDir}/（权限 600，已被 .gitignore 忽略）。`);
console.log('平台管理员只显示这一次：');
console.log('  用户名：admin');
console.log(`  密码：${adminPassword}`);
console.log('首次启动后请登录后台修改密码；需要重新生成时先备份 .env 与 secrets/ 再运行 --force。');
console.log('如修改 MYSQL_USER / MYSQL_DATABASE，请同步修改 secrets/database_url。');
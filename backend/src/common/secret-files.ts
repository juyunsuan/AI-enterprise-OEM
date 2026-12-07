import { readFileSync } from 'node:fs';

/**
 * Docker secrets 注入：优先读取 `<NAME>_FILE` 指向的文件，再回落到普通环境变量。
 * 根密钥不走镜像、不走 Git，也不建议长期放在 `docker inspect` 可见的环境变量里。
 */
export const ROOT_SECRET_NAMES = [
  'DATABASE_URL',
  'JWT_SECRET',
  'EXTERNAL_CRED_KEY',
  'ADMIN_USERNAME',
  'ADMIN_PASSWORD',
  'AWBOT_REMOTE_INTERNAL_SECRET',
  'INTERNAL_TOKEN',
  'SCRM_MATCH_SECRET',
  'OSS_ACCESS_KEY_ID',
  'OSS_ACCESS_KEY_SECRET',
  'OSS_SECURITY_TOKEN',
] as const;

export function applySecretFiles(
  names: readonly string[] = ROOT_SECRET_NAMES,
): void {
  for (const name of names) {
    const file = String(process.env[`${name}_FILE`] || '').trim();
    if (!file) continue;
    try {
      process.env[name] = readFileSync(file, 'utf8').trim();
    } catch {
      throw new Error(`${name}_FILE 无法读取：${file}`);
    }
  }
}

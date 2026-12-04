// 数据库方言判定的唯一入口：脚本侧（安装 / 迁移 / 备份 / 客户端生成）都从这里取，
// 避免各自用 protocol.startsWith 或硬编码目标导致 MySQL 与 PostgreSQL 口径漂移。

/** 把 DB_PROVIDER / 安装参数归一成 mysql | postgres；无法识别返回 null。 */
export function normalizeDialect(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'mysql' || v === 'mariadb') return 'mysql';
  if (v === 'pg' || v === 'postgres' || v === 'postgresql') return 'postgres';
  return null;
}

/** 从连接串协议判定方言；非数据库协议返回 null。 */
export function dialectFromUrl(value) {
  try {
    const protocol = new URL(value).protocol;
    if (protocol === 'mysql:') return 'mysql';
    if (protocol === 'postgres:' || protocol === 'postgresql:') return 'postgres';
  } catch {
    /* 非法 URL 由调用方决定报错 */
  }
  return null;
}

/** 运行期/脚本通用判定：显式 DB_PROVIDER 优先，回落 DATABASE_URL，最终默认 mysql（保持既有行为）。 */
export function detectDialect(env = process.env) {
  const explicit = normalizeDialect(env.DB_PROVIDER);
  if (explicit) return explicit;
  return dialectFromUrl(env.DATABASE_URL) || 'mysql';
}

/**
 * 解析数据库连接串（含凭据），供需要调用 mysqldump/pg_dump 的脚本使用。
 * 只做解析，不施加环境策略；生产/开发目标约束在 enterprise-environment.mjs。
 */
export function parseDatabaseUrl(value) {
  const url = new URL(value);
  const dialect = dialectFromUrl(value);
  if (!dialect) throw new Error('DATABASE_URL 只支持 mysql:// 或 postgresql://');
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  if (!database) throw new Error('DATABASE_URL 缺少数据库名');
  const schema = dialect === 'postgres'
    ? url.searchParams.get('schema') || 'public'
    : null;
  return {
    dialect,
    host: url.hostname,
    port: url.port || (dialect === 'postgres' ? '5432' : '3306'),
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    schema,
  };
}

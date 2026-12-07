/**
 * 敏感字段名表（整键匹配）：Comfy Cloud 的密文列 `keyCipher` 与 `comfyApiKey` 也在内——
 * 密文进日志同样是泄漏面（密钥轮换后旧日志就能被解开来）。
 */
const credentialField =
  /^(authorization|cookie|set-cookie|password|passwd|api[-_]?key|access[-_]?token|refresh[-_]?token|token|secret|database_url|credential|key[-_]?cipher|comfy[-_]?api[-_]?key|secret[-_]?id|secret[-_]?key|access[-_]?key(?:[-_]?id|[-_]?secret)?|security[-_]?token|private[-_]?key|client[-_]?secret)$/i;
function redactText(value: string) {
  return value
    .replace(/\bBearer\s+[^\s"<>]+/gi, 'Bearer [redacted]')
    .replace(/\bpostgres(?:ql)?:\/\/[^\s"<>]+/gi, '[database]')
    .replace(/(https?:\/\/)[^/@\s]+:[^/@\s]+@/gi, '$1[redacted]@')
    .replace(/\b(LTAI|AKID)[A-Za-z0-9]+/g, '$1[redacted]')
    .replace(
      /\b(?:gh[pousr]_|github_pat_|xox[baprs]-|AIza|sk_live_|rk_live_|whsec_|SG\.|sk-(?:ant-|proj-)?)[A-Za-z0-9_-]+/g,
      '[redacted-key]',
    )
    .replace(
      /(x-(?:oss|cos|tos)-security-token)\s*[:=]\s*[^\s,;]+/gi,
      '$1=[redacted]',
    )
    .replace(
      /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----|$)/g,
      '[private-key]',
    )
    .replace(
      /((?:api[-_]?key|access[-_]?token|refresh[-_]?token|password|secret)=)[^&\s"<>]+/gi,
      '$1[redacted]',
    );
}
export function redactLog(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[truncated]';
  if (typeof value === 'string') return redactText(value);
  if (value instanceof Error)
    return { name: value.name, message: redactText(value.message) };
  if (Array.isArray(value))
    return value.slice(0, 100).map((item) => redactLog(item, depth + 1));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        credentialField.test(key) ? '[redacted]' : redactLog(item, depth + 1),
      ]),
    );
  return value;
}
/** Structured metadata only; never pass raw upstream bodies. Redaction is defense in depth. */
export class Logger {
  constructor(private readonly context: string) {}
  log(message: unknown) {
    console.info(
      JSON.stringify({
        level: 'info',
        context: this.context,
        message: redactLog(message),
        at: new Date().toISOString(),
      }),
    );
  }
  warn(message: unknown) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        context: this.context,
        message: redactLog(message),
        at: new Date().toISOString(),
      }),
    );
  }
  error(message: unknown, _stack?: unknown) {
    void _stack;
    console.error(
      JSON.stringify({
        level: 'error',
        context: this.context,
        message: redactLog(message),
        at: new Date().toISOString(),
      }),
    );
  }
  debug(message: unknown) {
    if (process.env.LOG_LEVEL === 'debug') this.log(message);
  }
}

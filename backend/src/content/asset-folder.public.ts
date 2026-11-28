import type { Context } from 'hono';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { ok } from '../common/api';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import type { ApiEnv } from '../http/types';
import type { Services } from '../http/services';

/** 进程内限流：公开文件夹页 60 次/分/IP，防止链接被批量枚举与刷流量。 */
const hits = new Map<string, { count: number; resetAt: number }>();
const limited = (key: string, max: number) => {
  const now = Date.now();
  const row = hits.get(key);
  if (hits.size > 5000) {
    for (const [item, value] of hits)
      if (value.resetAt < now) hits.delete(item);
  }
  if (!row || row.resetAt < now) {
    hits.set(key, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  row.count += 1;
  return row.count > max;
};

const clientIp = (c: Context<ApiEnv>) =>
  (c.req.header('x-forwarded-for') || '').split(',')[0].trim() ||
  c.req.header('x-real-ip') ||
  '0.0.0.0';

/**
 * 数字资产文件夹公开分享（免登录）：
 * - GET /api/public/asset-folders/:slug
 * 只返回文件夹展示字段；关闭公开或标识不存在时统一按「不存在」处理。
 */
export function registerAssetFolderPublic(
  app: OpenAPIHono<ApiEnv>,
  services: Services,
) {
  app.get('/api/public/asset-folders/:slug', async (c) => {
    if (limited(`asset-folder:${clientIp(c)}`, 60)) {
      throw new BusinessException(
        ErrorCode.RATE_LIMITED,
        '访问太频繁，请稍后再试',
      );
    }
    return c.json(
      ok(await services.assetFolders.publicView(c.req.param('slug'))),
    );
  });
}

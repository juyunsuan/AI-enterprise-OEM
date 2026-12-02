import type { CurrentUser } from '../auth/current-user';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { PrismaService } from '../prisma/prisma.service';
import { AIPDD_PLATFORM_KEY_SETTINGS } from '../account/aipdd-key.service';

export const AIPDD_INTEGRATION_SETTINGS = 'aipdd_integration';

export type AipddIntegrationView = {
  enabled: boolean;
  platformReady: boolean;
  updatedAt: string | null;
};

type StoredPolicy = { enabled?: unknown };

/** 无副作用读取：供网关、模型设置等只读链路判断总开关。 */
export async function readAipddIntegration(prisma: PrismaService) {
  const [row, platformReady] = await Promise.all([
    prisma.systemSetting.findUnique({
      where: { key: AIPDD_INTEGRATION_SETTINGS },
    }),
    hasPlatformKey(prisma),
  ]);
  return { enabled: platformReady && normalize(row?.value, true) };
}

function normalize(raw: string | null | undefined, fallback: boolean): boolean {
  if (!raw) return fallback;
  try {
    const value = JSON.parse(raw) as StoredPolicy;
    return typeof value.enabled === 'boolean' ? value.enabled : fallback;
  } catch {
    return fallback;
  }
}

async function hasPlatformKey(prisma: PrismaService) {
  const row = await prisma.systemSetting.findUnique({
    where: { key: AIPDD_PLATFORM_KEY_SETTINGS },
  });
  if (row?.value) return true;
  return Boolean(String(process.env.AIPDD_PLATFORM_KEY || '').trim());
}

/**
 * AIPDD 对接总开关。
 * 关闭后所有 AIPDD 入口、模型、社交/业务门禁与余额展示下线；
 * 本站账号、工作台、数字资产、本地/自定义模型继续可用。
 * 未保存过策略时以平台 Key 是否就绪作为默认值：已配置平台 Key 才默认开启。
 */
export class AipddIntegrationService {
  constructor(private readonly prisma: PrismaService) {}

  private async platformKeyReady() {
    return hasPlatformKey(this.prisma);
  }

  async view(): Promise<AipddIntegrationView> {
    const [row, platformReady] = await Promise.all([
      this.prisma.systemSetting.findUnique({
        where: { key: AIPDD_INTEGRATION_SETTINGS },
      }),
      this.platformKeyReady(),
    ]);
    return {
      enabled: platformReady && normalize(row?.value, true),
      platformReady,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  async enabled(): Promise<boolean> {
    return (await this.view()).enabled;
  }

  async save(user: CurrentUser, enabled: boolean) {
    if (enabled && !(await this.platformKeyReady())) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '请先在「AIPDD 平台 Key」配置并验证平台 Key，再开启 AIPDD 对接',
      );
    }
    const value = JSON.stringify({ enabled });
    await this.prisma.systemSetting.upsert({
      where: { key: AIPDD_INTEGRATION_SETTINGS },
      create: { key: AIPDD_INTEGRATION_SETTINGS, value },
      update: { value },
    });
    await this.prisma.auditLog
      .create({
        data: {
          userId: user.userId,
          action: 'AIPDD_INTEGRATION_UPDATED',
          detail: enabled ? 'enabled' : 'disabled',
        },
      })
      .catch(() => undefined);
    return this.view();
  }
}

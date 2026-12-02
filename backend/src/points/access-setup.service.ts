import { isProviderSupported, type AccessSurface } from '@enterprise/contracts';
import type { CurrentUser } from '../auth/current-user';
import type { AipddKeyService } from '../account/aipdd-key.service';
import { readChannelPolicy } from '../content/channel-policy.service';
import type { ContentModelSettingService } from '../content/model-setting.service';
import type { OssSettingsService } from '../oss/oss-settings.service';
import type { AipddIntegrationService } from '../platform/aipdd-integration.service';
import type { PrismaService } from '../prisma/prisma.service';

export class AccessSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modelSettings: ContentModelSettingService,
    private readonly integration: AipddIntegrationService,
    private readonly keys: AipddKeyService,
    private readonly ossSettings: OssSettingsService,
  ) {}

  async status(
    user: CurrentUser,
    token: string,
    surface: AccessSurface = 'USER',
  ) {
    const [rechargeCount, settings, integration] = await Promise.all([
      this.prisma.rechargeOrder.count({
        where: { userId: user.userId, status: 'PAID' },
      }),
      this.modelSettings.settings(user, token),
      this.integration.view(),
    ]);
    const textSlot = settings.slots.find((slot) => slot.mediaType === 'text');
    const channel = settings.channels.find(
      (item) => item.id === textSlot?.channelId,
    );
    const modelConfigured = Boolean(
      textSlot?.model.trim() && channel?.available,
    );
    const rechargeCompleted = rechargeCount > 0;
    return {
      surface,
      requiredMode:
        surface === 'ADMIN'
          ? ('MODEL_ONLY' as const)
          : ('RECHARGE_OR_MODEL' as const),
      rechargeCompleted,
      modelConfigured,
      // AIPDD 关闭时，首次使用引导不适用：平台必须能进入本地工作台。
      completed: !integration.enabled
        ? true
        : surface === 'ADMIN'
          ? modelConfigured
          : rechargeCompleted || modelConfigured,
    };
  }

  async capabilities(user: CurrentUser) {
    const [policy, keyBound, oss, channelPolicy] = await Promise.all([
      this.integration.view(),
      this.keys.hasActiveBinding(user.userId),
      this.ossSettings.status().catch(() => ({ configured: false })),
      readChannelPolicy(this.prisma),
    ]);
    const gated = policy.enabled && keyBound;
    return {
      aipdd: {
        enabled: policy.enabled,
        platformReady: policy.platformReady,
        userKeyBound: keyBound,
        social: gated,
        business: gated,
        marketplace: gated,
        matching: gated,
        computeVisible: gated && isProviderSupported(channelPolicy, 'aipdd'),
        awcoinVisible: gated,
      },
      storage: { configured: oss.configured },
    };
  }
}

import type { AccessSurface } from '@enterprise/contracts';
import type { CurrentUser } from '../auth/current-user';
import type { ContentModelSettingService } from '../content/model-setting.service';
import type { PrismaService } from '../prisma/prisma.service';

export class AccessSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly modelSettings: ContentModelSettingService,
  ) {}

  async status(
    user: CurrentUser,
    token: string,
    surface: AccessSurface = 'USER',
  ) {
    const [rechargeCount, settings] = await Promise.all([
      this.prisma.rechargeOrder.count({
        where: { userId: user.userId, status: 'PAID' },
      }),
      this.modelSettings.settings(user, token),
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
      completed:
        surface === 'ADMIN'
          ? modelConfigured
          : rechargeCompleted || modelConfigured,
    };
  }
}

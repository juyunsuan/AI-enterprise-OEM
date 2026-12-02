import type { AipddKeyService } from '../account/aipdd-key.service';
import type { ContentModelSettingService } from '../content/model-setting.service';
import type { OssSettingsService } from '../oss/oss-settings.service';
import type { AipddIntegrationService } from '../platform/aipdd-integration.service';
import type { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../auth/current-user';
import { AccessSetupService } from './access-setup.service';
import { stub } from '../../test/doubles';

function harness(
  rechargeCount: number,
  modelConfigured: boolean,
  enabled = true,
) {
  const prisma = stub<PrismaService>({
    rechargeOrder: { count: async () => rechargeCount },
  });
  const settings = stub<ContentModelSettingService>({
    settings: async () => ({
      slots: [
        {
          mediaType: 'text',
          channelId: 1,
          model: modelConfigured ? 'gpt-x' : '',
        },
      ],
      channels: [{ id: 1, available: true }],
    }),
  });
  const integration = stub<AipddIntegrationService>({
    view: async () => ({
      enabled,
      platformReady: enabled,
      updatedAt: null,
    }),
  });
  const keys = stub<AipddKeyService>({
    hasActiveBinding: async () => false,
  });
  const oss = stub<OssSettingsService>({
    status: async () => ({
      configured: true,
      source: 'env',
      updatedAt: null,
      bucket: '',
      endpoint: '',
      region: '',
      dir: '',
      accessKeyIdMasked: '',
    }),
  });
  return new AccessSetupService(prisma, settings, integration, keys, oss);
}

const user = new CurrentUser('1', 'demo', 'user');

describe('AccessSetupService', () => {
  it('普通用户完成真实充值后放行', async () => {
    const status = await harness(1, false).status(user, '', 'USER');
    expect(status).toMatchObject({
      rechargeCompleted: true,
      modelConfigured: false,
      completed: true,
      requiredMode: 'RECHARGE_OR_MODEL',
    });
  });

  it('平台管理员不能仅靠充值完成初始化', async () => {
    const status = await harness(1, false).status(user, '', 'ADMIN');
    expect(status).toMatchObject({
      rechargeCompleted: true,
      modelConfigured: false,
      completed: false,
      requiredMode: 'MODEL_ONLY',
    });
  });

  it('可用文本模型配置可以完成平台管理员初始化', async () => {
    const status = await harness(0, true).status(user, '', 'ADMIN');
    expect(status).toMatchObject({
      rechargeCompleted: false,
      modelConfigured: true,
      completed: true,
    });
  });

  it('AIPDD 关闭时首次使用门控不阻断本地工作台', async () => {
    const status = await harness(0, false, false).status(user, '', 'USER');
    expect(status).toMatchObject({
      rechargeCompleted: false,
      modelConfigured: false,
      completed: true,
    });
  });
});

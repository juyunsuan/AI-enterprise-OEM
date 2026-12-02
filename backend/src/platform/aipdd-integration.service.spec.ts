import { CurrentUser } from '../auth/current-user';
import type { PrismaService } from '../prisma/prisma.service';
import { stub } from '../../test/doubles';
import { AipddIntegrationService } from './aipdd-integration.service';

function setup(platformKey = '') {
  const rows = new Map<
    string,
    { key: string; value: string; updatedAt: Date }
  >();
  if (platformKey) {
    rows.set('aipdd_platform_key', {
      key: 'aipdd_platform_key',
      value: 'cipher',
      updatedAt: new Date(),
    });
  }
  const prisma = {
    systemSetting: {
      findUnique: jest.fn(async ({ where }: { where: { key: string } }) => {
        const row = rows.get(where.key);
        return row ?? null;
      }),
      upsert: jest.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { key: string };
          create: { key: string; value: string };
          update: { value: string };
        }) => {
          const row = {
            key: where.key,
            value: create.value ?? update.value,
            updatedAt: new Date(),
          };
          rows.set(where.key, row);
          return row;
        },
      ),
    },
    auditLog: { create: jest.fn(async () => true) },
  };
  return {
    service: new AipddIntegrationService(stub<PrismaService>(prisma)),
    rows,
  };
}

const admin = new CurrentUser('1', 'admin', 'PLATFORM_ADMIN');

describe('AipddIntegrationService', () => {
  it('没有平台 Key 时默认关闭，平台使用本地能力', async () => {
    const { service } = setup();
    await expect(service.view()).resolves.toMatchObject({
      enabled: false,
      platformReady: false,
    });
  });

  it('已配置平台 Key 且未保存过策略时默认开启', async () => {
    const { service } = setup('sk-platform');
    await expect(service.view()).resolves.toMatchObject({
      enabled: true,
      platformReady: true,
    });
  });

  it('没有平台 Key 时不允许开启对接', async () => {
    const { service } = setup();
    await expect(service.save(admin, true)).rejects.toThrow(
      '请先在「AIPDD 平台 Key」配置',
    );
  });

  it('管理员可以关闭对接，并立即反映到策略', async () => {
    const { service } = setup('sk-platform');
    await expect(service.save(admin, false)).resolves.toMatchObject({
      enabled: false,
    });
    await expect(service.enabled()).resolves.toBe(false);
  });
});

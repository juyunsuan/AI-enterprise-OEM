import { OssSettingsService } from './oss-settings.service';

type Row = { key: string; value: string; updatedAt: Date } | null;

const makePrisma = () => {
  let row: Row = null;
  return {
    row: () => row,
    systemSetting: {
      findUnique: async () => row,
      upsert: async (arg: {
        where: { key: string };
        create: { key: string; value: string };
        update: { value: string };
      }) => {
        row = {
          key: arg.where.key,
          value: arg.create.value,
          updatedAt: new Date('2026-12-05T00:00:00Z'),
        };
        return row;
      },
    },
  };
};

describe('OssSettingsService provider matching', () => {
  const originalEnv = { ...process.env };
  let prisma: ReturnType<typeof makePrisma>;
  let service: OssSettingsService;

  beforeEach(() => {
    process.env.EXTERNAL_CRED_KEY = 'unit-cred-key';
    process.env.OSS_ACCESS_KEY_ID = 'unit-env-key';
    process.env.OSS_ACCESS_KEY_SECRET = 'unit-env-secret';
    delete process.env.OSS_PROVIDER;
    prisma = makePrisma();
    service = new OssSettingsService(
      prisma as unknown as ConstructorParameters<typeof OssSettingsService>[0],
    );
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('normalizes a pasted full Tencent domain to the bare endpoint', async () => {
    const saved = await service.save({
      provider: 'tencent',
      bucket: 'zzxxae-1449988251',
      endpoint: 'https://zzxxae-1449988251.cos.ap-guangzhou.myqcloud.com',
      region: 'ap-guangzhou',
      accessKeyId: 'AKID-unit',
      accessKeySecret: 'unit-secret',
    });
    expect(saved.provider).toBe('tencent');
    expect(saved.endpoint).toBe('cos.ap-guangzhou.myqcloud.com');
    const view = await service.status();
    expect(view.source).toBe('db');
    expect(view.provider).toBe('tencent');
    expect(view.endpoint).toBe('cos.ap-guangzhou.myqcloud.com');
  });

  it('rejects an endpoint that belongs to a different cloud', async () => {
    await expect(
      service.save({
        provider: 'tencent',
        bucket: 'unit-bucket-1250000000',
        endpoint: 'oss-cn-beijing.aliyuncs.com',
        region: 'ap-guangzhou',
        accessKeyId: 'AKID-unit',
        accessKeySecret: 'unit-secret',
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('与所选平台不匹配'),
    });
  });

  it('rejects a region that contradicts the endpoint', async () => {
    await expect(
      service.save({
        provider: 'volcano',
        bucket: 'unit-bucket',
        endpoint: 'tos-cn-beijing.volces.com',
        region: 'cn-shanghai',
        accessKeyId: 'AK-unit',
        accessKeySecret: 'unit-secret',
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('不一致'),
    });
  });

  it('defaults legacy rows without provider to Aliyun', async () => {
    await service.save({
      bucket: 'unit-bucket',
      endpoint: 'oss-cn-beijing.aliyuncs.com',
      region: 'cn-beijing',
      accessKeyId: 'unit-access-key',
      accessKeySecret: 'unit-access-secret',
    });
    const view = await service.status();
    expect(view.provider).toBe('aliyun');
  });
});

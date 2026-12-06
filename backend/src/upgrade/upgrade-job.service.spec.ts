import { CurrentUser } from '../auth/current-user';
import type { IdentityService } from '../identity/identity.service';
import type { PrismaService } from '../prisma/prisma.service';
import { stub } from '../../test/doubles';
import type { UpgradePackageService } from './upgrade-package.service';
import { UpgradeJobService } from './upgrade-job.service';

describe('平台升级 GitHub 自动更新门禁', () => {
  const user = new CurrentUser('admin', 'admin', 'admin');
  const prisma = {
    platformUpgradeJob: { findFirst: jest.fn() },
  };
  const packages = { pullLatest: jest.fn() };
  const identity = { audit: jest.fn() };
  const jobs = new UpgradeJobService(
    stub<PrismaService>(prisma),
    stub<UpgradePackageService>(packages),
    stub<IdentityService>(identity),
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.platformUpgradeJob.findFirst.mockResolvedValue(null);
  });

  it('未输入 UPDATE 时不拉取 GitHub 代码', async () => {
    await expect(
      jobs.createAutoUpdate(user, { confirmation: 'restore' }),
    ).rejects.toThrow('请输入 UPDATE');
    expect(packages.pullLatest).not.toHaveBeenCalled();
  });

  it('已有任务执行中时拒绝再次自动更新', async () => {
    prisma.platformUpgradeJob.findFirst.mockResolvedValueOnce({
      id: 7,
      type: 'UPGRADE',
    });
    await expect(
      jobs.createAutoUpdate(user, { confirmation: 'UPDATE' }),
    ).rejects.toThrow('已有任务正在进行');
    expect(packages.pullLatest).not.toHaveBeenCalled();
  });
});

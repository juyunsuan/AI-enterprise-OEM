import { Prisma } from '../../generated/prisma';
import type { PrismaService } from '../prisma/prisma.service';
import type { PointsSettingsService } from './points-settings.service';
import { PointsService } from './points.service';
import { stub } from '../../test/doubles';

describe('PointsService 积分授权', () => {
  it('被授权账号余额不足时整笔使用授权人积分并落授权人流水', async () => {
    const pointAccount = {
      findUnique: jest.fn(async ({ where }: { where: { userId: string } }) => ({
        userId: where.userId,
        balanceAmount: new Prisma.Decimal(where.userId === 'grantor' ? 20 : 0),
      })),
      updateMany: jest.fn(async ({ where }: { where: { userId: string } }) => ({
        count: where.userId === 'grantor' ? 1 : 0,
      })),
    };
    const pointDelegation = {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 9,
          grantorUserId: 'grantor',
          granteeUserId: 'grantee',
          limitAmount: new Prisma.Decimal(10),
          usedAmount: new Prisma.Decimal(2),
          status: 'ACTIVE',
          expiresAt: null,
        },
      ]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const pointTransaction = {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 100,
        ...data,
      })),
    };
    const tx = { pointAccount, pointDelegation, pointTransaction };
    const prisma = stub<PrismaService>({
      pointAccount,
      $transaction: async (fn: (client: typeof tx) => unknown) => fn(tx),
    });
    const service = new PointsService(prisma, stub<PointsSettingsService>({}));

    const result = await service.debit('grantee', 'SPEND', 5, {
      scene: 'ai_service',
      refType: 'module',
      refId: 'job-1',
    });

    expect(result).toEqual({ balance: 0, txId: 100 });
    expect(pointDelegation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { usedAmount: { increment: 5 } } }),
    );
    expect(pointTransaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'grantor',
        type: 'SPEND',
        amount: -5,
        counterparty: 'grantee',
        refType: 'point_delegation',
        refId: '9',
      }),
    });
  });

  it('非授权人撤销授权时返回不存在，避免越权探测', async () => {
    const prisma = stub<PrismaService>({
      pointDelegation: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    });
    const service = new PointsService(prisma, stub<PointsSettingsService>({}));

    await expect(service.revokeDelegation('attacker', 9)).rejects.toMatchObject(
      {
        errorCode: { code: 404 },
      },
    );
  });
});

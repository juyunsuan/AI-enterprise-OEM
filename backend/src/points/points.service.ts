import { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { PointsSettingsService } from './points-settings.service';

/** 入账类型：与 point_transactions.type 注释一致。 */
export type CreditType =
  'RECHARGE' | 'RECHARGE_BONUS' | 'EARN' | 'TRANSFER_IN' | 'ADMIN_ADJUST';

export interface LedgerInput {
  scene?: string;
  counterparty?: string;
  refType?: string;
  refId?: string;
  operator?: string;
  remark?: string;
  /**
   * 结算幂等键：传入则受 point_transactions 唯一约束保护。重复入账（同键）不再加余额、
   * 不落第二条流水，返回 `applied: false`；用于充值等「可恢复结算」的资金步骤。
   */
  idempotencyKey?: string;
}

function dayStart(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
}

/** 展示用：Decimal → number（保留 4 位足够积分）。 */
function toNum(v: Prisma.Decimal | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  return Number(v);
}

/** Prisma 唯一约束冲突（P2002）：用于把「重复入账」与真正的失败区分开。 */
function isUniqueViolation(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    (error as { code?: string }).code === 'P2002'
  );
}

/**
 * 积分总账：余额的任何增减都必须经过这里落一条 point_transactions 流水，
 * Σ流水 = 余额，全量可对账。扣费用 `updateMany({balance:{gte}})+decrement` 原子完成，
 * count=0 即余额不足（并发安全，无需行锁）。赚分/花分的具体数量都取自 PointsSettingsService。
 */
export class PointsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PointsSettingsService,
  ) {}

  /** 取账户，不存在则建（余额 0）。 */
  async ensureAccount(userId: string) {
    const existing = await this.prisma.pointAccount.findUnique({
      where: { userId },
    });
    if (existing) return existing;
    try {
      return await this.prisma.pointAccount.create({
        data: { userId },
      });
    } catch {
      // 并发创建撞 unique：回读即可
      return (await this.prisma.pointAccount.findUnique({
        where: { userId },
      }))!;
    }
  }

  /**
   * 入账（余额增加）。type 决定累加哪个统计列。
   * 传 idempotencyKey 时按唯一键幂等：重复入账不再加余额、不落第二条流水，返回 `applied:false`。
   */
  async credit(
    userId: string,
    type: CreditType,
    amount: number,
    input: LedgerInput = {},
  ) {
    const value = Number(amount.toFixed(4));
    if (!(value > 0)) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '入账积分必须为正数');
    }
    await this.ensureAccount(userId);
    const totalField =
      type === 'RECHARGE' || type === 'RECHARGE_BONUS'
        ? 'totalRechargeAmount'
        : 'totalEarnAmount';
    try {
      return await this.prisma.$transaction(async (tx) => {
        const account = await tx.pointAccount.update({
          where: { userId },
          data: {
            balanceAmount: { increment: value },
            [totalField]: { increment: value },
            // 有余额了：欠费状态回归正常（充值/入账即时解冻新增能力）
            ...(type === 'RECHARGE' || type === 'RECHARGE_BONUS'
              ? { status: 'ACTIVE', arrearsSince: null }
              : {}),
          },
        });
        const txRow = await tx.pointTransaction.create({
          data: {
            userId,
            type,
            scene: input.scene || '',
            amount: value,
            balanceAmount: account.balanceAmount,
            counterparty: input.counterparty || '',
            refType: input.refType || '',
            refId: input.refId || '',
            operator: input.operator || '',
            remark: (input.remark || '').slice(0, 500),
            ...(input.idempotencyKey
              ? { idempotencyKey: input.idempotencyKey }
              : {}),
          },
        });
        return {
          applied: true,
          balance: toNum(account.balanceAmount),
          txId: txRow.id,
        };
      });
    } catch (error) {
      // 带幂等键的重复入账：唯一约束令整笔事务回滚（余额未被改动），按「已入账」返回。
      if (!input.idempotencyKey || !isUniqueViolation(error)) throw error;
      const account = await this.ensureAccount(userId);
      const existing = await this.prisma.pointTransaction.findFirst({
        where: { idempotencyKey: input.idempotencyKey },
      });
      return {
        applied: false,
        balance: toNum(account.balanceAmount),
        txId: existing?.id ?? 0,
      };
    }
  }

  /**
   * 事务内入账：与业务状态变更同事务提交（服务市集收益入账）。
   * 调用前需确保账户存在（`summary`/`debit` 已创建）。
   */
  async creditTx(
    tx: Prisma.TransactionClient,
    userId: string,
    type: CreditType,
    amount: number,
    input: LedgerInput = {},
  ) {
    const value = Number(amount.toFixed(4));
    if (!(value > 0)) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '入账积分必须为正数');
    }
    const totalField =
      type === 'RECHARGE' || type === 'RECHARGE_BONUS'
        ? 'totalRechargeAmount'
        : 'totalEarnAmount';
    const account = await tx.pointAccount.update({
      where: { userId },
      data: {
        balanceAmount: { increment: value },
        [totalField]: { increment: value },
      },
    });
    const txRow = await tx.pointTransaction.create({
      data: {
        userId,
        type,
        scene: input.scene || '',
        amount: value,
        balanceAmount: account.balanceAmount,
        counterparty: input.counterparty || '',
        refType: input.refType || '',
        refId: input.refId || '',
        operator: input.operator || '',
        remark: (input.remark || '').slice(0, 500),
        ...(input.idempotencyKey
          ? { idempotencyKey: input.idempotencyKey }
          : {}),
      },
    });
    return { balance: toNum(account.balanceAmount), txId: txRow.id };
  }

  /**
   * 退款入账：由业务事务传入 tx，余额增加与业务状态变更同事务提交。
   * 退款冲减「累计消费」而非计入「累计赚取」，保证累计消费是净支出。
   * 调用前需确保账户存在（下单扣费时已创建）。
   */
  async refundTx(
    tx: Prisma.TransactionClient,
    userId: string,
    amount: number,
    input: LedgerInput = {},
  ) {
    const value = Number(amount.toFixed(4));
    if (!(value > 0)) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '退款积分必须为正数');
    }
    const account = await tx.pointAccount.update({
      where: { userId },
      data: {
        balanceAmount: { increment: value },
        totalSpendAmount: { decrement: value },
      },
    });
    const txRow = await tx.pointTransaction.create({
      data: {
        userId,
        type: 'REFUND',
        scene: input.scene || '',
        amount: value,
        balanceAmount: account.balanceAmount,
        counterparty: input.counterparty || '',
        refType: input.refType || '',
        refId: input.refId || '',
        operator: input.operator || '',
        remark: (input.remark || '').slice(0, 500),
      },
    });
    return { balance: toNum(account.balanceAmount), txId: txRow.id };
  }

  /**
   * 充值退款冲回：余额减少、累计充值同步冲减，写负数 REFUND 流水。
   * 与消费退款（refundTx，正数 REFUND）区分：这里是「钱退出去了，把当初送的积分扣回来」。
   * 幂等键由退款单号派生；`allowNegative=false` 时余额不足整笔拒绝，
   * `true` 时允许余额为负并置欠费（钱已退，不能因为积分不足让账悬空）。
   */
  async rechargeRefund(
    userId: string,
    input: {
      principal: number;
      bonus?: number;
      allowNegative: boolean;
      refId: string;
      principalKey: string;
      bonusKey: string;
      operator?: string;
      remark?: string;
    },
  ) {
    const principal = Number(input.principal.toFixed(4));
    const bonus = Number((input.bonus ?? 0).toFixed(4));
    if (principal < 0 || bonus < 0) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '冲回积分不能为负数');
    }
    await this.ensureAccount(userId);
    if (principal + bonus <= 0) {
      const account = await this.ensureAccount(userId);
      return {
        applied: false,
        principalApplied: false,
        bonusApplied: false,
        balance: toNum(account.balanceAmount),
      };
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.pointTransaction.findMany({
          where: {
            idempotencyKey: { in: [input.principalKey, input.bonusKey] },
          },
          select: { idempotencyKey: true },
        });
        const appliedKeys = new Set(
          existing.map((row) => row.idempotencyKey || ''),
        );
        const principalToApply = appliedKeys.has(input.principalKey)
          ? 0
          : principal;
        const bonusToApply = appliedKeys.has(input.bonusKey) ? 0 : bonus;
        const total = principalToApply + bonusToApply;
        const account = await tx.pointAccount.findUnique({
          where: { userId },
        });
        if (!account) {
          throw new BusinessException(
            ErrorCode.INTERNAL_ERROR,
            '积分账户不存在',
          );
        }
        if (total <= 0) {
          return {
            applied: false,
            principalApplied: false,
            bonusApplied: false,
            balance: toNum(account.balanceAmount),
          };
        }
        const before = toNum(account.balanceAmount);
        if (!input.allowNegative && before < total) {
          throw new BusinessException(ErrorCode.POINTS_INSUFFICIENT);
        }
        const newTotalRecharge = Math.max(
          0,
          toNum(account.totalRechargeAmount) - total,
        );
        if (input.allowNegative) {
          await tx.pointAccount.update({
            where: { userId },
            data: {
              balanceAmount: { decrement: total },
              totalRechargeAmount: newTotalRecharge,
            },
          });
        } else {
          const res = await tx.pointAccount.updateMany({
            where: { userId, balanceAmount: { gte: total } },
            data: {
              balanceAmount: { decrement: total },
              totalRechargeAmount: newTotalRecharge,
            },
          });
          if (res.count === 0) {
            throw new BusinessException(ErrorCode.POINTS_INSUFFICIENT);
          }
        }
        const updated = await tx.pointAccount.findUnique({
          where: { userId },
        });
        const after = toNum(updated!.balanceAmount);
        if (after < 0) {
          await tx.pointAccount.update({
            where: { userId },
            data: { status: 'ARREARS', arrearsSince: new Date() },
          });
        }
        const base = {
          userId,
          type: 'REFUND',
          scene: 'recharge_refund',
          refType: 'recharge_refund',
          refId: input.refId,
          operator: input.operator || '',
          remark: (input.remark || '').slice(0, 500),
        };
        if (principalToApply > 0) {
          await tx.pointTransaction.create({
            data: {
              ...base,
              amount: -principalToApply,
              balanceAmount: after + bonusToApply,
              idempotencyKey: input.principalKey,
            },
          });
        }
        if (bonusToApply > 0) {
          await tx.pointTransaction.create({
            data: {
              ...base,
              amount: -bonusToApply,
              balanceAmount: after,
              idempotencyKey: input.bonusKey,
            },
          });
        }
        return {
          applied: true,
          principalApplied: principalToApply > 0,
          bonusApplied: bonusToApply > 0,
          balance: after,
        };
      });
    } catch (error) {
      // 并发重复冲回：唯一键让整笔事务回滚，按「已处理」返回余额。
      if (!isUniqueViolation(error)) throw error;
      const account = await this.ensureAccount(userId);
      return {
        applied: false,
        principalApplied: false,
        bonusApplied: false,
        balance: toNum(account.balanceAmount),
      };
    }
  }

  /**
   * 退还「邀请返佣」：充值退款时把当初发放给邀请人的 EARN 按比例收回。
   * 与充值本金冲回不同，不动 `totalRechargeAmount`，只冲余额与累计赚取；
   * `allowNegative=false` 时最多扣到余额为 0（不把无辜的后续充值扣成负数）。
   */
  async clawbackInviteReward(
    userId: string,
    input: {
      amount: number;
      allowNegative: boolean;
      refType: string;
      refId: string;
      remark: string;
      idempotencyKey: string;
    },
  ) {
    const requested = Number(input.amount.toFixed(4));
    if (!(requested > 0)) return { applied: 0 };
    await this.ensureAccount(userId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.pointTransaction.findFirst({
          where: { idempotencyKey: input.idempotencyKey },
          select: { id: true },
        });
        if (existing) return { applied: 0 };
        const account = await tx.pointAccount.findUnique({ where: { userId } });
        if (!account) return { applied: 0 };
        const balance = toNum(account.balanceAmount);
        const value = input.allowNegative
          ? requested
          : Math.min(requested, Math.max(balance, 0));
        if (value <= 0) return { applied: 0 };
        const earnCut = Math.min(
          value,
          Math.max(toNum(account.totalEarnAmount), 0),
        );
        const updated = await tx.pointAccount.update({
          where: { userId },
          data: {
            balanceAmount: { decrement: value },
            totalEarnAmount: { decrement: earnCut },
            ...(balance - value < 0
              ? { status: 'ARREARS', arrearsSince: new Date() }
              : {}),
          },
        });
        await tx.pointTransaction.create({
          data: {
            userId,
            type: 'REFUND',
            scene: 'invite',
            amount: -value,
            balanceAmount: updated.balanceAmount,
            refType: input.refType,
            refId: input.refId,
            operator: 'system',
            remark: input.remark.slice(0, 500),
            idempotencyKey: input.idempotencyKey,
          },
        });
        return { applied: value };
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      return { applied: 0 };
    }
  }

  /**
   * 扣减（余额减少）：原子比较-扣减，余额不足抛 POINTS_INSUFFICIENT。
   */
  async debit(
    userId: string,
    type: 'SPEND' | 'TRANSFER_OUT' | 'ADMIN_ADJUST',
    amount: number,
    input: LedgerInput = {},
  ) {
    const value = Number(amount.toFixed(4));
    if (!(value > 0)) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '扣减积分必须为正数');
    }
    await this.ensureAccount(userId);
    return this.prisma.$transaction((tx) =>
      this.debitInTx(tx, userId, type, value, input),
    );
  }

  private async debitInTx(
    tx: Prisma.TransactionClient,
    userId: string,
    type: 'SPEND' | 'TRANSFER_OUT' | 'ADMIN_ADJUST',
    value: number,
    input: LedgerInput,
  ) {
    const own = await tx.pointAccount.updateMany({
      where: { userId, balanceAmount: { gte: value } },
      data: {
        balanceAmount: { decrement: value },
        totalSpendAmount: { increment: value },
      },
    });
    if (own.count > 0) {
      const account = await tx.pointAccount.findUnique({ where: { userId } });
      const txRow = await tx.pointTransaction.create({
        data: {
          userId,
          type,
          scene: input.scene || '',
          amount: -value,
          balanceAmount: account!.balanceAmount,
          counterparty: input.counterparty || '',
          refType: input.refType || '',
          refId: input.refId || '',
          operator: input.operator || '',
          remark: (input.remark || '').slice(0, 500),
          ...(input.idempotencyKey
            ? { idempotencyKey: input.idempotencyKey }
            : {}),
        },
      });
      return { balance: toNum(account!.balanceAmount), txId: txRow.id };
    }
    if (type !== 'SPEND') {
      throw new BusinessException(ErrorCode.POINTS_INSUFFICIENT);
    }

    const now = new Date();
    const candidates = await tx.pointDelegation.findMany({
      where: {
        granteeUserId: userId,
        status: 'ACTIVE',
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
    });
    for (const delegation of candidates) {
      const limit = toNum(delegation.limitAmount);
      const used = toNum(delegation.usedAmount);
      if (limit - used < value) continue;
      const reserved = await tx.pointDelegation.updateMany({
        where: {
          id: delegation.id,
          status: 'ACTIVE',
          usedAmount: { lte: new Prisma.Decimal(limit).minus(value) },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        data: { usedAmount: { increment: value } },
      });
      if (reserved.count === 0) continue;
      const paid = await tx.pointAccount.updateMany({
        where: {
          userId: delegation.grantorUserId,
          balanceAmount: { gte: value },
        },
        data: {
          balanceAmount: { decrement: value },
          totalSpendAmount: { increment: value },
        },
      });
      if (paid.count === 0) {
        await tx.pointDelegation.updateMany({
          where: { id: delegation.id },
          data: { usedAmount: { decrement: value } },
        });
        continue;
      }
      const grantor = await tx.pointAccount.findUnique({
        where: { userId: delegation.grantorUserId },
      });
      const grantee = await tx.pointAccount.findUnique({ where: { userId } });
      const txRow = await tx.pointTransaction.create({
        data: {
          userId: delegation.grantorUserId,
          type: 'SPEND',
          scene: input.scene || '',
          amount: -value,
          balanceAmount: grantor!.balanceAmount,
          counterparty: userId,
          refType: 'point_delegation',
          refId: String(delegation.id),
          operator: input.operator || '',
          remark: (input.remark || `授权账号 ${userId} 消费`).slice(0, 500),
        },
      });
      return { balance: toNum(grantee!.balanceAmount), txId: txRow.id };
    }
    throw new BusinessException(ErrorCode.POINTS_INSUFFICIENT);
  }

  /**
   * 事务内扣减：与业务状态变更同事务提交，供「扣分 + 发卡」这类必须原子的兑换使用。
   * 与 `debit` 同一套条件更新，余额不足抛 POINTS_INSUFFICIENT 并让整笔事务回滚。
   * 调用方需保证账户已存在（余额校验前已 ensureAccount）。
   */
  async debitTx(
    tx: Prisma.TransactionClient,
    userId: string,
    type: 'SPEND' | 'TRANSFER_OUT' | 'ADMIN_ADJUST',
    amount: number,
    input: LedgerInput = {},
  ) {
    const value = Number(amount.toFixed(4));
    if (!(value > 0)) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '扣减积分必须为正数');
    }
    return this.debitInTx(tx, userId, type, value, input);
  }

  async listDelegations(
    userId: string,
    opts: {
      page: number;
      pageSize: number;
      direction: 'OUTGOING' | 'INCOMING' | 'ALL';
    },
  ) {
    const where: Prisma.PointDelegationWhereInput =
      opts.direction === 'OUTGOING'
        ? { grantorUserId: userId }
        : opts.direction === 'INCOMING'
          ? { granteeUserId: userId }
          : { OR: [{ grantorUserId: userId }, { granteeUserId: userId }] };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.pointDelegation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
      }),
      this.prisma.pointDelegation.count({ where }),
    ]);
    const labels = await this.delegationLabels(rows);
    return {
      list: rows.map((row) => this.delegationView(row, labels)),
      total,
      page: opts.page,
      pageSize: opts.pageSize,
    };
  }

  async createDelegation(
    userId: string,
    input: {
      identifier: string;
      amount: number;
      expiresAt?: string | null;
      note?: string;
    },
  ) {
    const amount = Number(input.amount.toFixed(4));
    if (!(amount > 0)) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '授权额度必须为正数');
    }
    const target = await this.resolveUser(input.identifier);
    if (!target) {
      throw new BusinessException(
        ErrorCode.NOT_FOUND,
        '被授权账号不存在：请检查邀请码或用户名',
      );
    }
    const granteeUserId = String(target.id);
    if (granteeUserId === userId) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '不能授权给自己');
    }
    if (target.status !== 'ACTIVE') {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        '被授权账号状态异常，无法授权',
      );
    }
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (
      expiresAt &&
      (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date())
    ) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '授权到期时间必须晚于当前时间',
      );
    }
    const row = await this.prisma.pointDelegation.create({
      data: {
        grantorUserId: userId,
        granteeUserId,
        limitAmount: amount,
        expiresAt,
        note: (input.note || '').trim(),
      },
    });
    const labels = await this.delegationLabels([row]);
    return this.delegationView(row, labels);
  }

  async revokeDelegation(userId: string, id: number) {
    const revoked = await this.prisma.pointDelegation.updateMany({
      where: { id, grantorUserId: userId, status: 'ACTIVE' },
      data: { status: 'REVOKED' },
    });
    const row = await this.prisma.pointDelegation.findFirst({
      where: { id, grantorUserId: userId },
    });
    if (!row) {
      throw new BusinessException(ErrorCode.NOT_FOUND, '积分授权不存在');
    }
    if (revoked.count === 0 && row.status !== 'REVOKED') {
      throw new BusinessException(
        ErrorCode.CONFLICT,
        '积分授权当前状态不可撤销',
      );
    }
    const labels = await this.delegationLabels([row]);
    return this.delegationView(row, labels);
  }

  private delegationView(
    row: Prisma.PointDelegationGetPayload<Record<string, never>>,
    labels: Map<string, string>,
  ) {
    const limitAmount = toNum(row.limitAmount);
    const usedAmount = toNum(row.usedAmount);
    const remainingAmount = Math.max(
      0,
      Number((limitAmount - usedAmount).toFixed(4)),
    );
    const status =
      row.status !== 'ACTIVE'
        ? 'REVOKED'
        : row.expiresAt && row.expiresAt <= new Date()
          ? 'EXPIRED'
          : remainingAmount <= 0
            ? 'EXHAUSTED'
            : 'ACTIVE';
    return {
      id: row.id,
      grantorUserId: row.grantorUserId,
      granteeUserId: row.granteeUserId,
      grantorUsername: labels.get(row.grantorUserId) || row.grantorUserId,
      granteeUsername: labels.get(row.granteeUserId) || row.granteeUserId,
      limitAmount,
      usedAmount,
      remainingAmount,
      status,
      expiresAt: row.expiresAt,
      note: row.note,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async delegationLabels(
    rows: Prisma.PointDelegationGetPayload<Record<string, never>>[],
  ) {
    const ids = [
      ...new Set(rows.flatMap((row) => [row.grantorUserId, row.granteeUserId])),
    ]
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0);
    const accounts = ids.length
      ? await this.prisma.account.findMany({
          where: { id: { in: ids } },
          select: { id: true, username: true },
        })
      : [];
    return new Map(
      accounts.map((account) => [String(account.id), account.username]),
    );
  }

  /**
   * 赠送：邀请码或用户名解析对手方，双向原子流水。
   * 校验：转账开关、金额下限、当日笔数/额度上限、手续费率。
   */
  async transfer(fromUserId: string, identifier: string, amount: number) {
    const cfg = await this.settings.view();
    if (!cfg.transferEnabled) {
      throw new BusinessException(ErrorCode.FORBIDDEN, '积分赠送功能已关闭');
    }
    const value = Number(amount.toFixed(4));
    if (!(value >= cfg.transferMin)) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `单次赠送不得低于 ${cfg.transferMin} 积分`,
      );
    }
    const target = await this.resolveUser(identifier);
    if (!target) {
      throw new BusinessException(
        ErrorCode.NOT_FOUND,
        '接收方不存在：请检查邀请码或用户名',
      );
    }
    const toUserId = String(target.id);
    if (toUserId === fromUserId) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '不能赠送给自己');
    }
    if (target.status !== 'ACTIVE') {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        '接收方账户状态异常，无法接收赠送',
      );
    }
    // 当日赠送限额（笔数 + 总额）
    const since = dayStart();
    const todayOut = await this.prisma.pointTransaction.aggregate({
      where: {
        userId: fromUserId,
        type: 'TRANSFER_OUT',
        createdAt: { gte: since },
      },
      _sum: { amount: true },
      _count: { _all: true },
    });
    if (
      cfg.transferDailyCount > 0 &&
      todayOut._count._all >= cfg.transferDailyCount
    ) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        `今日赠送笔数已达上限（${cfg.transferDailyCount} 笔）`,
      );
    }
    if (
      cfg.transferDailyPoints > 0 &&
      Math.abs(toNum(todayOut._sum.amount)) + value > cfg.transferDailyPoints
    ) {
      throw new BusinessException(
        ErrorCode.FORBIDDEN,
        `今日赠送额度已达上限（${cfg.transferDailyPoints} 积分）`,
      );
    }
    const fee = Number(((value * cfg.transferFeePercent) / 100).toFixed(4));
    const received = Number((value - fee).toFixed(4));
    await this.ensureAccount(toUserId);
    // 先扣（原子、并发安全），成功后再入账，扣不成功不入账
    const out = await this.debit(fromUserId, 'TRANSFER_OUT', value, {
      scene: 'gift',
      counterparty: toUserId,
      remark:
        fee > 0
          ? `赠送给 ${target.username}（含手续费 ${fee}）`
          : `赠送给 ${target.username}`,
    });
    const inRes = await this.credit(toUserId, 'TRANSFER_IN', received, {
      scene: 'gift',
      counterparty: fromUserId,
      remark: `收到积分赠送${fee > 0 ? `（手续费 ${fee}）` : ''}`,
    });
    return {
      sent: value,
      received,
      fee,
      fromBalance: out.balance,
      toBalance: inRes.balance,
      toUsername: target.username,
    };
  }

  /** 赠送对手方脱敏预览（输入邀请码/用户名 → 展示可接收的用户名）。 */
  async previewTransfer(identifier: string) {
    const cfg = await this.settings.view();
    if (!cfg.transferEnabled) {
      throw new BusinessException(ErrorCode.FORBIDDEN, '积分赠送功能已关闭');
    }
    const target = await this.resolveUser(identifier);
    if (!target) {
      throw new BusinessException(
        ErrorCode.NOT_FOUND,
        '接收方不存在：请检查邀请码或用户名',
      );
    }
    return {
      exists: true,
      displayName: maskUsername(target.username),
      userId: String(target.id),
      transferMin: cfg.transferMin,
      feePercent: cfg.transferFeePercent,
    };
  }

  /** 按邀请码或用户名解析账户。 */
  async resolveUser(identifier: string) {
    const key = identifier.trim();
    if (!key) return null;
    const byCode = await this.prisma.account.findFirst({
      where: { inviteCode: key.toUpperCase() },
    });
    if (byCode) return byCode;
    return this.prisma.account.findFirst({ where: { username: key } });
  }

  /**
   * 计费扣减入口：按 code 查 ModulePricing。
   * FREE 且未超月免费额→不扣；METERED→按 unitPrice×quantity 扣，低于 minCharge 起扣。
   * 落 usage_events（供日账单/趋势）；实时扣费记 billTxId。
   */
  async charge(
    userId: string,
    code: string,
    quantity: number,
    refId = '',
  ): Promise<{ charged: number; balance: number; skipped: boolean }> {
    const calc = await this.computeChargeable(userId, code, quantity);
    const pricing = calc.pricing;
    // 未配置或未启用：视为免费，不拦截业务
    if (!pricing || !pricing.enabled || calc.amount <= 0) {
      await this.prisma.usageEvent.create({
        data: {
          userId,
          code,
          quantityAmount: calc.qty,
          occurredAt: new Date(),
          billed: 0,
          remark: '免费额内/未计费',
        },
      });
      return {
        charged: 0,
        balance: toNum((await this.ensureAccount(userId)).balanceAmount),
        skipped: true,
      };
    }
    const debit = await this.debit(userId, 'SPEND', calc.amount, {
      scene: code,
      refType: 'module',
      refId,
      remark: `${code} 消耗 ${calc.qty}${pricing.unit}×${toNum(pricing.unitPriceAmount)}`,
    });
    await this.prisma.usageEvent.create({
      data: {
        userId,
        code,
        quantityAmount: calc.qty,
        occurredAt: new Date(),
        billed: 1,
        billTxId: debit.txId,
        remark: `实时扣费 ${calc.amount}`,
      },
    });
    return { charged: calc.amount, balance: debit.balance, skipped: false };
  }

  /**
   * 计费计算共用口径：METERED 才扣；月免费额（freeQuotaAmount）按自然月已用量抵扣，
   * 只扣超出部分；低于 minCharge 起扣额按起扣。FREE / 未启用 / 额内都返回 amount=0。
   */
  private async computeChargeable(
    userId: string,
    code: string,
    quantity: number,
  ) {
    const pricing = await this.prisma.modulePricing.findUnique({
      where: { code },
    });
    if (!pricing || !pricing.enabled) {
      return { pricing, amount: 0, qty: Number(quantity.toFixed(4)) };
    }
    const qty = Number(quantity.toFixed(4));
    const unitPrice = toNum(pricing.unitPriceAmount);
    if (pricing.mode !== 'METERED' || unitPrice <= 0) {
      return { pricing, amount: 0, qty };
    }
    let chargeQty = qty;
    const free = toNum(pricing.freeQuotaAmount);
    if (free > 0) {
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const used = await this.prisma.usageEvent.aggregate({
        where: { userId, code, occurredAt: { gte: monthStart } },
        _sum: { quantityAmount: true },
      });
      const remainingFree = Math.max(0, free - toNum(used._sum.quantityAmount));
      chargeQty = Math.max(0, Number((qty - remainingFree).toFixed(4)));
    }
    let amount = Number((unitPrice * chargeQty).toFixed(4));
    const minCharge = toNum(pricing.minChargeAmount);
    if (amount > 0 && amount < minCharge) amount = minCharge;
    return { pricing, amount, qty };
  }

  /** 预检（quote）：只读判断这笔消耗需要多少积分、余额够不够，不落库。 */
  async quote(userId: string, code: string, quantity: number) {
    const calc = await this.computeChargeable(userId, code, quantity);
    const account = await this.ensureAccount(userId);
    return {
      chargeable: calc.amount > 0,
      amount: calc.amount,
      balance: toNum(account.balanceAmount),
      sufficient: toNum(account.balanceAmount) >= calc.amount,
    };
  }

  /**
   * 模块实时扣费的统一入口（业务侧钩子用）：成功就扣，余额不足绝不把已完成
   * 的业务接口改成报错，只把账户转入欠费冻结态（宽限策略见日批）；其它异常静默。
   */
  async chargeSafely(
    userId: string,
    code: string,
    quantity: number,
    refId = '',
  ): Promise<void> {
    try {
      await this.charge(userId, code, quantity, refId);
    } catch (error) {
      if (
        error instanceof BusinessException &&
        error.errorCode.code === ErrorCode.POINTS_INSUFFICIENT.code
      ) {
        await this.ensureAccount(userId);
        await this.prisma.pointAccount
          .update({
            where: { userId },
            data: { status: 'ARREARS', arrearsSince: new Date() },
          })
          .catch(() => undefined);
      }
      // 其它异常不阻断业务主流程
    }
  }

  /** 轻量余额：只查账户行、不存在按 0（心跳/客户端概览高频读取，不在这里建账）。 */
  async balance(userId: string) {
    const row = await this.prisma.pointAccount.findUnique({
      where: { userId },
      select: { balanceAmount: true },
    });
    return row ? toNum(row.balanceAmount) : 0;
  }

  /** 账户总览：余额 + 三项累计 + 状态。 */
  async summary(userId: string) {
    const account = await this.ensureAccount(userId);
    return {
      balance: toNum(account.balanceAmount),
      totalRecharge: toNum(account.totalRechargeAmount),
      totalEarn: toNum(account.totalEarnAmount),
      totalSpend: toNum(account.totalSpendAmount),
      status: account.status,
      arrearsSince: account.arrearsSince,
    };
  }

  /** 流水分页（用户/管理端共用），type/scene 可选过滤。 */
  async transactions(
    userId: string,
    opts: { page: number; size: number; type?: string; scene?: string },
  ) {
    const where: Prisma.PointTransactionWhereInput = { userId };
    if (opts.type) where.type = opts.type;
    if (opts.scene) where.scene = opts.scene;
    const [list, total] = await this.prisma.$transaction([
      this.prisma.pointTransaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (opts.page - 1) * opts.size,
        take: opts.size,
      }),
      this.prisma.pointTransaction.count({ where }),
    ]);
    return {
      total,
      page: opts.page,
      size: opts.size,
      list: list.map((row) => ({
        id: row.id,
        type: row.type,
        scene: row.scene,
        amount: toNum(row.amount),
        balanceAmount: toNum(row.balanceAmount),
        counterparty: row.counterparty,
        refType: row.refType,
        refId: row.refId,
        remark: row.remark,
        createdAt: row.createdAt,
      })),
    };
  }

  /** 注册赠分 + 邀请奖励：邀请人当日预算帽内发放，被邀请人拿 signupBonus。best-effort，调用方 try/catch。 */
  async grantOnRegister(newUserId: string, inviterId: number | null) {
    const cfg = await this.settings.view();
    const result: { signup: number; invitee: number; invite: number } = {
      signup: 0,
      invitee: 0,
      invite: 0,
    };
    if (cfg.signupBonus > 0) {
      await this.credit(newUserId, 'EARN', cfg.signupBonus, {
        scene: 'register',
        remark: '新用户注册奖励',
      });
      result.signup = cfg.signupBonus;
    }
    // 使用邀请码注册的被邀人额外奖励（与注册赠分叠加，管理员可单独设为 0 关闭）
    if (
      inviterId &&
      cfg.inviteeRewardSignup > 0 &&
      (await this.withinRewardBudget(cfg.inviteeRewardSignup))
    ) {
      const applied = await this.credit(
        newUserId,
        'EARN',
        cfg.inviteeRewardSignup,
        {
          scene: 'invite',
          counterparty: String(inviterId),
          refType: 'invite_signup',
          refId: newUserId,
          remark: '受邀注册奖励',
          idempotencyKey: `invitee:register:${newUserId}`,
        },
      );
      if (applied.applied) result.invitee = cfg.inviteeRewardSignup;
    }
    if (inviterId && cfg.inviteRewardSignup > 0) {
      const grantedToday = await this.prisma.pointTransaction.count({
        where: {
          userId: String(inviterId),
          type: 'EARN',
          scene: 'invite',
          createdAt: { gte: dayStart() },
        },
      });
      const withinDailyInvite =
        cfg.inviteDailyCount <= 0 || grantedToday < cfg.inviteDailyCount;
      const withinBudget = await this.withinRewardBudget(
        cfg.inviteRewardSignup,
      );
      if (withinDailyInvite && withinBudget) {
        await this.credit(String(inviterId), 'EARN', cfg.inviteRewardSignup, {
          scene: 'invite',
          counterparty: newUserId,
          refType: 'register',
          refId: newUserId,
          remark: '邀请好友注册奖励',
        });
        result.invite = cfg.inviteRewardSignup;
      }
    }
    return result;
  }

  /** 被邀请人充值返奖：每笔已付充值都按实付积分百分比给邀请人（每人累计上限 + 全站日预算帽）。 */
  async grantOnRecharge(
    inviterId: number,
    inviteeUserId: string,
    paidAmountPoints: number,
    orderId: string,
  ) {
    const cfg = await this.settings.view();
    if (cfg.inviteRechargePercent <= 0) return 0;
    let reward = Number(
      ((paidAmountPoints * cfg.inviteRechargePercent) / 100).toFixed(4),
    );
    if (cfg.inviteRechargeCap > 0) {
      // 上限按「每个被邀请人累计已返」计算，兼容改造前仅首充的流水。
      const granted = await this.prisma.pointTransaction.aggregate({
        where: {
          userId: String(inviterId),
          type: 'EARN',
          scene: 'invite',
          refType: { in: ['recharge', 'first_recharge'] },
          counterparty: inviteeUserId,
        },
        _sum: { amount: true },
      });
      const remaining = cfg.inviteRechargeCap - toNum(granted._sum.amount);
      reward = Math.min(reward, Math.max(remaining, 0));
    }
    if (reward <= 0) return 0;
    if (!(await this.withinRewardBudget(reward))) return 0;
    const applied = await this.credit(String(inviterId), 'EARN', reward, {
      scene: 'invite',
      counterparty: inviteeUserId,
      refType: 'recharge',
      refId: orderId,
      remark: `好友充值奖励（订单 ${orderId}）`,
      // 同一笔订单并发/重复回调只发一次
      idempotencyKey: `invite:recharge:${orderId}`,
    });
    return applied.applied ? reward : 0;
  }

  /** 全站奖励日预算帽：当日 EARN 总额 + 本次 ≤ cap（cap=0 不限）。 */
  private async withinRewardBudget(amount: number) {
    const cfg = await this.settings.view();
    if (cfg.rewardDailyCap <= 0) return true;
    const agg = await this.prisma.pointTransaction.aggregate({
      where: { type: 'EARN', createdAt: { gte: dayStart() } },
      _sum: { amount: true },
    });
    return toNum(agg._sum.amount) + amount <= cfg.rewardDailyCap;
  }

  /** 管理员手动调整：正数入账、负数扣减，记 operator。 */
  async adminAdjust(
    operatorId: string,
    userId: string,
    delta: number,
    remark: string,
  ) {
    const value = Number(delta.toFixed(4));
    if (value === 0) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '调整数量不能为 0');
    }
    if (value > 0) {
      return this.credit(userId, 'ADMIN_ADJUST', value, {
        scene: 'admin',
        operator: operatorId,
        remark: remark || '管理员调整',
      });
    }
    return this.debit(userId, 'ADMIN_ADJUST', Math.abs(value), {
      scene: 'admin',
      operator: operatorId,
      remark: remark || '管理员调整',
    });
  }

  /** 管理端账户查询（可按用户名/邀请码过滤后取账户与余额）。 */
  async adminFindAccounts(keyword: string, page: number, size: number) {
    const key = keyword.trim();
    const userWhere = key
      ? {
          OR: [
            { username: { contains: key } },
            { inviteCode: { equals: key.toUpperCase() } },
          ],
        }
      : {};
    const matchedUsers = key
      ? await this.prisma.account.findMany({
          where: userWhere,
          select: { id: true },
        })
      : [];
    if (key && !matchedUsers.length) {
      return { list: [], total: 0 };
    }
    const [accounts, total] = await this.prisma.$transaction([
      this.prisma.pointAccount.findMany({
        where: key
          ? { userId: { in: matchedUsers.map((u) => String(u.id)) } }
          : {},
        orderBy: { balanceAmount: 'desc' },
        skip: (page - 1) * size,
        take: size,
      }),
      this.prisma.pointAccount.count({
        where: key
          ? { userId: { in: matchedUsers.map((u) => String(u.id)) } }
          : {},
      }),
    ]);
    const ids = accounts.map((a) => a.userId);
    const users = await this.prisma.account.findMany({
      where: { id: { in: ids.map((id) => Number(id)) } },
      select: { id: true, username: true, inviteCode: true },
    });
    const nameMap = new Map(users.map((u) => [String(u.id), u]));
    return {
      list: accounts.map((a) => ({
        userId: a.userId,
        username: nameMap.get(a.userId)?.username || '',
        inviteCode: nameMap.get(a.userId)?.inviteCode || '',
        balance: toNum(a.balanceAmount),
        totalRecharge: toNum(a.totalRechargeAmount),
        totalEarn: toNum(a.totalEarnAmount),
        totalSpend: toNum(a.totalSpendAmount),
        status: a.status,
      })),
      total,
    };
  }
}

function maskUsername(username: string): string {
  if (username.length <= 2) return `${username[0] || ''}*`;
  return `${username[0]}${'*'.repeat(Math.min(username.length - 2, 6))}${username[username.length - 1]}`;
}

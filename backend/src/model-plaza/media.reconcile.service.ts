import type { PrismaService } from '../prisma/prisma.service';
import { AccountCrypto } from '../account/account-crypto';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import { pageOf, pageParam, text } from '../common/api';
import { toJsonInput } from '../common/json-input';
import { queryVolcengineBill } from './billing.client';
import type { VolcBillRow } from './billing.client';
import type { MediaProvider } from './media.types';

type BillingScope = 'ALL' | MediaProvider;

const DRIFT_THRESHOLD_RMB = 0.01;

function amount(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function round6(value: number): number {
  return Number(value.toFixed(6));
}

function guessProvider(product: string): MediaProvider {
  const name = product.toLowerCase();
  if (
    name.includes('mediakit') ||
    name.includes('智能处理') ||
    name.includes('媒体处理')
  ) {
    return 'MediaKit';
  }
  if (
    name.includes('语音') ||
    name.includes('asr') ||
    name.includes('tts') ||
    name.includes('openspeech')
  ) {
    return 'DoubaoSpeech';
  }
  return 'VolcengineArk';
}

function dayRange(period: string): { gte: Date; lte: Date } {
  const start = new Date(`${period}T00:00:00`);
  const end = new Date(start.getTime() + 86_400_000 - 1);
  return { gte: start, lte: end };
}

/**
 * 火山账单对账（可选）：
 * - 未配置 AK/SK：状态 DISABLED，不影响媒体调用与积分；
 * - 已配置：按产品线拉取账单快照，和内部 model_usage_lines 暂估成本比对；
 * - 差异不自动调整用户积分，只做成本核算与告警。
 */
export class MediaBillingService {
  private readonly crypto = new AccountCrypto();

  constructor(private readonly prisma: PrismaService) {}

  private async credential() {
    return this.prisma.billingCredential.findUnique({
      where: { provider: 'Volcengine' },
    });
  }

  private mask(cipher: string): string {
    if (!cipher) return '';
    try {
      const plain = this.crypto.decrypt(cipher);
      return plain.length <= 8
        ? '*'.repeat(plain.length)
        : `${plain.slice(0, 4)}…${plain.slice(-4)}`;
    } catch {
      return '****';
    }
  }

  async view() {
    const [credential, lastRun, snapshots] = await Promise.all([
      this.credential(),
      this.prisma.billingReconcileRun.findFirst({
        orderBy: { id: 'desc' },
      }),
      this.prisma.upstreamBillSnapshot.findMany({
        orderBy: { id: 'desc' },
        take: 50,
      }),
    ]);
    return {
      configured: Boolean(
        credential?.accessKeyCipher && credential?.secretKeyCipher,
      ),
      enabled: Boolean(credential?.enabled),
      region: credential?.region ?? 'cn-beijing',
      action: credential?.action ?? 'ListBillOverviewByProd',
      version: credential?.version ?? '2022-01-01',
      accessKeyMasked: credential ? this.mask(credential.accessKeyCipher) : '',
      lastRun: lastRun
        ? {
            id: lastRun.id,
            provider: lastRun.provider,
            period: lastRun.period,
            status: lastRun.status,
            scanned: lastRun.scanned,
            matched: lastRun.matched,
            drift: lastRun.drift,
            message: lastRun.message,
            startedAt: lastRun.startedAt.toISOString(),
            finishedAt: lastRun.finishedAt
              ? lastRun.finishedAt.toISOString()
              : null,
          }
        : null,
      snapshots: snapshots.map((row) => ({
        id: row.id,
        provider: row.provider,
        period: row.period,
        product: row.product,
        tool: row.tool,
        unit: row.unit,
        quantity: amount(row.quantity),
        amountRmb: amount(row.amountRmb),
        internalCostRmb: amount(row.internalCostRmb),
        varianceRmb: amount(row.varianceRmb),
        source: row.source,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async saveCredentials(
    userId: string,
    body: {
      accessKey: string;
      secretKey: string;
      region: string;
      action: string;
      version: string;
      enabled: boolean;
    },
  ) {
    const existing = await this.credential();
    const accessKey = text(body.accessKey);
    const secretKey = text(body.secretKey);
    const accessCipher = accessKey
      ? this.crypto.encrypt(accessKey)
      : (existing?.accessKeyCipher ?? '');
    const secretCipher = secretKey
      ? this.crypto.encrypt(secretKey)
      : (existing?.secretKeyCipher ?? '');
    const configured = Boolean(accessCipher && secretCipher);
    if (body.enabled && !configured) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '启用自动对账前请先填写火山账号 AccessKey 与 SecretKey',
      );
    }
    await this.prisma.billingCredential.upsert({
      where: { provider: 'Volcengine' },
      create: {
        provider: 'Volcengine',
        accessKeyCipher: accessCipher,
        secretKeyCipher: secretCipher,
        region: text(body.region) || 'cn-beijing',
        action: text(body.action) || 'ListBillOverviewByProd',
        version: text(body.version) || '2022-01-01',
        enabled: body.enabled && configured,
        updatedBy: userId,
      },
      update: {
        accessKeyCipher: accessCipher,
        secretKeyCipher: secretCipher,
        region: text(body.region) || 'cn-beijing',
        action: text(body.action) || 'ListBillOverviewByProd',
        version: text(body.version) || '2022-01-01',
        enabled: body.enabled && configured,
        updatedBy: userId,
      },
    });
    await this.prisma.auditLog
      .create({
        data: {
          userId,
          action: 'MODEL_BILLING_CREDENTIAL_SAVE',
          detail: body.enabled
            ? '启用火山账单自动对账'
            : '关闭火山账单自动对账',
        },
      })
      .catch(() => undefined);
    return this.view();
  }

  private async internalCost(
    provider: string,
    period: string,
    unit: string,
    tool: string,
  ) {
    const range = period.endsWith('-01')
      ? (() => {
          const start = new Date(`${period}T00:00:00`);
          const monthEnd = new Date(
            start.getFullYear(),
            start.getMonth() + 1,
            1,
          );
          const now = new Date();
          return { gte: start, lte: now < monthEnd ? now : monthEnd };
        })()
      : dayRange(period);
    const row = await this.prisma.modelUsageLine.aggregate({
      where: {
        provider,
        ...(unit ? { unit } : {}),
        ...(tool ? { modelKey: tool } : {}),
        createdAt: range,
      },
      _sum: { upstreamCostRmb: true },
    });
    return amount(row._sum.upstreamCostRmb);
  }

  async importRows(
    _userId: string,
    input: {
      period: string;
      provider: MediaProvider;
      rows: {
        product: string;
        tool: string;
        unit: string;
        quantity: number;
        amountRmb: number;
      }[];
    },
    source = 'IMPORT',
  ) {
    let imported = 0;
    for (const row of input.rows) {
      const tool = text(row.tool);
      const unit = text(row.unit);
      const internal = await this.internalCost(
        input.provider,
        input.period,
        unit,
        tool,
      );
      const variance = round6(amount(row.amountRmb) - internal);
      await this.prisma.upstreamBillSnapshot.upsert({
        where: {
          provider_period_product_tool_unit: {
            provider: input.provider,
            period: input.period,
            product: text(row.product) || '未识别产品',
            tool,
            unit,
          },
        },
        create: {
          provider: input.provider,
          period: input.period,
          product: text(row.product) || '未识别产品',
          tool,
          unit,
          quantity: amount(row.quantity),
          amountRmb: amount(row.amountRmb),
          internalCostRmb: internal,
          varianceRmb: variance,
          source,
          raw: toJsonInput(row),
        },
        update: {
          quantity: amount(row.quantity),
          amountRmb: amount(row.amountRmb),
          internalCostRmb: internal,
          varianceRmb: variance,
          source,
          raw: toJsonInput(row),
        },
      });
      imported += 1;
    }
    return { imported };
  }

  private async providerOfProduct(product: string): Promise<MediaProvider> {
    const mapped = await this.prisma.billingProductMap.findUnique({
      where: { product },
    });
    if (mapped) {
      return mapped.provider === 'MediaKit' ||
        mapped.provider === 'DoubaoSpeech'
        ? mapped.provider
        : 'VolcengineArk';
    }
    return guessProvider(product);
  }

  private runView(row: {
    id: number;
    provider: string;
    period: string;
    status: string;
    scanned: number;
    matched: number;
    drift: number;
    message: string;
    startedAt: Date;
    finishedAt: Date | null;
  }) {
    return {
      id: row.id,
      provider: row.provider,
      period: row.period,
      status: row.status,
      scanned: row.scanned,
      matched: row.matched,
      drift: row.drift,
      message: row.message,
      startedAt: row.startedAt.toISOString(),
      finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    };
  }

  async reconcile(
    _userId: string,
    input: { period: string; provider: BillingScope },
  ) {
    const run = await this.prisma.billingReconcileRun.create({
      data: {
        provider: input.provider,
        period: input.period,
        status: 'RUNNING',
      },
    });
    const credential = await this.credential();
    if (
      !credential?.enabled ||
      !credential.accessKeyCipher ||
      !credential.secretKeyCipher
    ) {
      const updated = await this.prisma.billingReconcileRun.update({
        where: { id: run.id },
        data: {
          status: 'DISABLED',
          message: '未配置/未启用火山账单 AK/SK，自动对账停用；可手动导入账单',
          finishedAt: new Date(),
        },
      });
      return this.runView(updated);
    }
    try {
      const rows = await queryVolcengineBill(
        {
          accessKey: this.crypto.decrypt(credential.accessKeyCipher),
          secretKey: this.crypto.decrypt(credential.secretKeyCipher),
          region: credential.region,
          action: credential.action,
          version: credential.version,
        },
        input.period,
      );
      if (!rows.length) {
        const updated = await this.prisma.billingReconcileRun.update({
          where: { id: run.id },
          data: {
            status: 'OK',
            scanned: 0,
            matched: 0,
            drift: 0,
            message: '账单接口未返回明细（当前周期可能还没有用量）',
            finishedAt: new Date(),
          },
        });
        return this.runView(updated);
      }
      const grouped = new Map<
        string,
        VolcBillRow & { provider: MediaProvider }
      >();
      for (const row of rows) {
        const provider = await this.providerOfProduct(row.product);
        if (input.provider !== 'ALL' && provider !== input.provider) continue;
        const key = `${provider}\u0000${row.product}\u0000${row.tool}\u0000${row.unit}`;
        const existing = grouped.get(key);
        if (existing) {
          existing.quantity += row.quantity;
          existing.amountRmb += row.amountRmb;
        } else {
          grouped.set(key, { ...row, provider });
        }
      }
      let matched = 0;
      let drift = 0;
      for (const row of grouped.values()) {
        const result = await this.importRows(
          _userId,
          {
            period: input.period,
            provider: row.provider,
            rows: [
              {
                product: row.product,
                tool: row.tool,
                unit: row.unit,
                quantity: row.quantity,
                amountRmb: row.amountRmb,
              },
            ],
          },
          'API',
        );
        void result;
        const snapshot = await this.prisma.upstreamBillSnapshot.findUnique({
          where: {
            provider_period_product_tool_unit: {
              provider: row.provider,
              period: input.period,
              product: row.product,
              tool: row.tool,
              unit: row.unit,
            },
          },
        });
        if (Math.abs(amount(snapshot?.varianceRmb)) > DRIFT_THRESHOLD_RMB)
          drift += 1;
        else matched += 1;
      }
      const updated = await this.prisma.billingReconcileRun.update({
        where: { id: run.id },
        data: {
          status: drift > 0 ? 'DRIFT' : 'OK',
          scanned: grouped.size,
          matched,
          drift,
          message: drift
            ? `发现 ${drift} 组账单与内部暂估差异超过 ${DRIFT_THRESHOLD_RMB} 元，请人工核对`
            : `已核对 ${grouped.size} 组账单，差异在阈值内`,
          finishedAt: new Date(),
        },
      });
      return this.runView(updated);
    } catch (error) {
      const updated = await this.prisma.billingReconcileRun.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          message: (error instanceof Error ? error.message : '对账失败').slice(
            0,
            500,
          ),
          finishedAt: new Date(),
        },
      });
      return this.runView(updated);
    }
  }

  /** 调度入口：仅在已配置并启用 AK/SK 时运行，失败不抛出。 */
  async autoRun(): Promise<void> {
    const credential = await this.credential();
    if (!credential?.enabled) return;
    const now = new Date();
    const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const latest = await this.prisma.billingReconcileRun.findFirst({
      where: { period, provider: 'ALL' },
      orderBy: { id: 'desc' },
    });
    if (
      latest &&
      latest.startedAt.toDateString() === now.toDateString() &&
      latest.status !== 'FAILED'
    ) {
      return;
    }
    await this.reconcile('system', { period, provider: 'ALL' });
  }

  async snapshots(query: {
    page: number;
    pageSize: number;
    period: string;
    provider: string;
  }) {
    const { page, pageSize, offset } = pageParam(query.page, query.pageSize);
    const where = {
      ...(query.period ? { period: query.period } : {}),
      ...(query.provider ? { provider: query.provider } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.upstreamBillSnapshot.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: offset,
        take: pageSize,
      }),
      this.prisma.upstreamBillSnapshot.count({ where }),
    ]);
    return pageOf(
      rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        period: row.period,
        product: row.product,
        tool: row.tool,
        unit: row.unit,
        quantity: amount(row.quantity),
        amountRmb: amount(row.amountRmb),
        internalCostRmb: amount(row.internalCostRmb),
        varianceRmb: amount(row.varianceRmb),
        source: row.source,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    );
  }
}

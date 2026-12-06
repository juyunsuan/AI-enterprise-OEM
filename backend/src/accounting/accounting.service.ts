import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma';
import type { CurrentUser } from '../auth/current-user';
import type { AiEvalService } from '../ai/ai-eval.service';
import { pageParam, text } from '../common/api';
import { decodeBase64File } from '../common/base64-file';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import type { IdentityService } from '../identity/identity.service';
import { kbChatMulti, parseJsonObject, resolveKbLlm } from '../kb/kb-llm';
import type { PrismaService } from '../prisma/prisma.service';
import type { SystemAssetService } from '../system-asset/system-asset.service';
import {
  DEFAULT_AUX_ITEMS,
  SMALL_ENTERPRISE_SUBJECTS,
  isCashSubject,
  isDebitCategory,
} from './accounting-preset';

type Row = Record<string, unknown>;
type Tx = Prisma.TransactionClient;
const D = (value: unknown) =>
  new Prisma.Decimal(value == null || value === '' ? 0 : text(value, '0'));
const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2).toFixed(2);
const num = (value: unknown, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const bool = (value: unknown, fallback = false) =>
  typeof value === 'boolean' ? value : fallback;
const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
const record = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string' && item) out[key] = item;
    else if (typeof item === 'number') out[key] = String(item);
  }
  return out;
};
const auxKeyOf = (aux: Record<string, string>) =>
  Object.entries(aux)
    .filter(([, value]) => value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}:${value}`)
    .join('|');
const periodOf = (date: string) => String(date || '').slice(0, 7);
const currentPeriod = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
};
const periodStart = (period: string) => `${period}-01`;
const periodEnd = (period: string) => {
  const [year, month] = period.split('-').map(Number);
  const last = new Date(year, month, 0).getDate();
  return `${period}-${String(last).padStart(2, '0')}`;
};
const monthRange = (from: string, to: string) => {
  const out: string[] = [];
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  if (!fy || !fm || !ty || !tm) return out;
  let y = fy;
  let m = fm;
  for (let guard = 0; guard < 120; guard += 1) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (y === ty && m === tm) break;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
};
const monthsBack = (period: string, count: number) => {
  const [year, month] = period.split('-').map(Number);
  const out: string[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const date = new Date(year, month - 1 - index, 1);
    out.push(
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
    );
  }
  return out;
};
const iso = (value: Date | null | undefined) =>
  value ? value.toISOString() : null;

type TrialRow = {
  code: string;
  name: string;
  category: string;
  direction: string;
  level: number;
  isLeaf: boolean;
  openingDebit: Prisma.Decimal;
  openingCredit: Prisma.Decimal;
  periodDebit: Prisma.Decimal;
  periodCredit: Prisma.Decimal;
  closingDebit: Prisma.Decimal;
  closingCredit: Prisma.Decimal;
};

/**
 * 财税服务 · 财务记账内核。
 * 权限沿用「服务商代账、企业只读」：账套服务商本人或指派职员可写，企业当事人只读，平台管理员可协助。
 * 申报链路不在此模块：报税仍走现有企享云账号池、材料包与申报单。
 */
export class AccountingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityService,
    private readonly systemAsset: SystemAssetService,
    private readonly aiEval: AiEvalService,
  ) {}

  private async loadSet(
    user: CurrentUser,
    accountSetId: number,
    write = false,
  ) {
    const id = Number(accountSetId);
    if (!Number.isFinite(id) || id <= 0)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '账套 ID 不合法');
    const row = await this.prisma.accountSet.findUnique({ where: { id } });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '账套不存在');
    const admin = this.identity.isPlatformAdmin(user);
    const providerSide =
      row.providerUserId === user.userId || row.staffUserId === user.userId;
    let enterpriseSide = false;
    if (!admin && !providerSide) {
      const enterprises = await this.identity.myEnterprises(user.userId);
      enterpriseSide = enterprises.some((item) => item.id === row.enterpriseId);
    }
    if (!admin && !providerSide && !enterpriseSide)
      throw new BusinessException(
        ErrorCode.NOT_FOUND,
        '账套不存在或不在可见范围',
      );
    if (write && !admin && !providerSide)
      throw new BusinessException(
        ErrorCode.ROLE_MISMATCH,
        '企业侧只读：记账由签约服务商承办',
      );
    if (write && row.status !== 'ACTIVE')
      throw new BusinessException(ErrorCode.BAD_REQUEST, '账套已归档，只读');
    return row;
  }

  private async ensurePeriodOpen(accountSetId: number, period: string) {
    const set = await this.prisma.accountSet.findUnique({
      where: { id: accountSetId },
    });
    if (!set) throw new BusinessException(ErrorCode.NOT_FOUND, '账套不存在');
    if (set.lockedPeriod && period <= set.lockedPeriod)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `${period} 已结账，期间锁定`,
      );
    const row = await this.prisma.accountingPeriod.findUnique({
      where: { accountSetId_period: { accountSetId, period } },
    });
    if (row?.status === 'CLOSED')
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `${period} 已结账，期间锁定`,
      );
  }

  private async audit(
    accountSetId: number,
    user: CurrentUser,
    action: string,
    targetType: string,
    targetId: string,
    detail: string,
  ) {
    await this.prisma.accountingAuditLog.create({
      data: {
        accountSetId,
        userId: user.userId,
        action,
        targetType,
        targetId,
        detail: detail.slice(0, 500),
      },
    });
  }

  private decorateProfile(row: {
    id: number;
    name: string;
    enterpriseId: number;
    providerUserId: string;
    staffUserId: string;
    status: string;
    taxpayerType: string;
    accountingStandard: string;
    currency: string;
    startPeriod: string;
    lockedPeriod: string;
    remark: string;
    initializedAt: Date | null;
    openingConfirmedAt: Date | null;
    createdAt: Date;
  }) {
    return {
      accountSetId: row.id,
      name: row.name,
      enterpriseId: row.enterpriseId,
      providerUserId: row.providerUserId,
      staffUserId: row.staffUserId,
      status: row.status,
      taxpayerType: row.taxpayerType,
      accountingStandard: row.accountingStandard,
      currency: row.currency,
      startPeriod: row.startPeriod,
      lockedPeriod: row.lockedPeriod,
      remark: row.remark,
      initialized: Boolean(row.initializedAt),
      openingConfirmed: Boolean(row.openingConfirmedAt),
      createdAt: row.createdAt.toISOString(),
    };
  }

  async profile(user: CurrentUser, query: { accountSetId: number }) {
    const set = await this.loadSet(user, query.accountSetId);
    return this.decorateProfile(set);
  }

  async saveProfile(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const updated = await this.prisma.accountSet.update({
      where: { id: set.id },
      data: {
        taxpayerType: text(body.taxpayerType, set.taxpayerType).toUpperCase(),
        accountingStandard: text(
          body.accountingStandard,
          set.accountingStandard,
        ),
        currency: text(body.currency, set.currency).toUpperCase(),
        startPeriod: text(body.startPeriod, set.startPeriod),
        remark: text(body.remark, set.remark).slice(0, 500),
      },
    });
    await this.audit(
      set.id,
      user,
      'PROFILE_SAVE',
      'ACCOUNT_SET',
      String(set.id),
      '更新账套档案',
    );
    return this.decorateProfile(updated);
  }

  async subjects(user: CurrentUser, query: { accountSetId: number }) {
    const set = await this.loadSet(user, query.accountSetId);
    const rows = await this.prisma.accountingSubject.findMany({
      where: { accountSetId: set.id },
      orderBy: { code: 'asc' },
    });
    return rows.map((row) => ({
      ...row,
      auxTypes: strings(row.auxTypes),
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async saveSubject(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const code = text(body.code).trim();
    const name = text(body.name).trim();
    if (!code || !name)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '科目编码与名称必填');
    const parentCode = text(body.parentCode).trim();
    let level = 1;
    if (parentCode) {
      const parent = await this.prisma.accountingSubject.findUnique({
        where: {
          accountSetId_code: { accountSetId: set.id, code: parentCode },
        },
      });
      if (!parent)
        throw new BusinessException(ErrorCode.BAD_REQUEST, '上级科目不存在');
      level = parent.level + 1;
    }
    const auxTypes = strings(body.auxTypes);
    const data = {
      accountSetId: set.id,
      code,
      name,
      category: text(body.category, 'ASSET'),
      direction: text(body.direction, 'DEBIT'),
      parentCode,
      level,
      isLeaf: bool(body.isLeaf, true),
      enabled: bool(body.enabled, true),
      auxTypes,
    };
    const id = num(body.id);
    const row = id
      ? await this.prisma.accountingSubject.update({
          where: { id },
          data,
        })
      : await this.prisma.accountingSubject.upsert({
          where: { accountSetId_code: { accountSetId: set.id, code } },
          create: { ...data, preset: false },
          update: data,
        });
    if (parentCode) {
      await this.prisma.accountingSubject.updateMany({
        where: { accountSetId: set.id, code: parentCode },
        data: { isLeaf: false },
      });
    }
    await this.audit(
      set.id,
      user,
      id ? 'SUBJECT_UPDATE' : 'SUBJECT_CREATE',
      'SUBJECT',
      String(row.id),
      `${code} ${name}`,
    );
    return {
      ...row,
      auxTypes: strings(row.auxTypes),
      createdAt: row.createdAt.toISOString(),
    };
  }

  async removeSubject(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const id = num(body.id);
    const row = await this.prisma.accountingSubject.findFirst({
      where: { id, accountSetId: set.id },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '科目不存在');
    const used = await this.prisma.accountingVoucherEntry.count({
      where: { subjectCode: row.code, voucher: { accountSetId: set.id } },
    });
    const opened = await this.prisma.accountingOpeningBalance.count({
      where: { accountSetId: set.id, subjectCode: row.code },
    });
    if (used || opened)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '科目已有凭证或期初余额，不能删除，可停用',
      );
    await this.prisma.accountingSubject.delete({ where: { id } });
    await this.audit(
      set.id,
      user,
      'SUBJECT_REMOVE',
      'SUBJECT',
      String(id),
      `${row.code} ${row.name}`,
    );
    return { id };
  }

  async initSubjects(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const existing = await this.prisma.accountingSubject.count({
      where: { accountSetId: set.id },
    });
    if (existing > 0 && !bool(body.reset))
      return { accountSetId: set.id, created: 0 };
    if (existing > 0) {
      const used = await this.prisma.accountingVoucher.count({
        where: { accountSetId: set.id },
      });
      const opened = await this.prisma.accountingOpeningBalance.count({
        where: { accountSetId: set.id },
      });
      if (used || opened)
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '已有凭证或期初余额，不能重置科目',
        );
      await this.prisma.accountingSubject.deleteMany({
        where: { accountSetId: set.id },
      });
    }
    const standard = text(body.standard, 'SMALL_ENTERPRISE');
    await this.prisma.accountingSubject.createMany({
      data: SMALL_ENTERPRISE_SUBJECTS.map((item) => ({
        accountSetId: set.id,
        code: item.code,
        name: item.name,
        category: item.category,
        direction: item.direction,
        parentCode: '',
        level: 1,
        isLeaf: true,
        enabled: true,
        auxTypes: item.auxTypes ?? [],
        preset: true,
      })),
    });
    const auxCount = await this.prisma.accountingAuxItem.count({
      where: { accountSetId: set.id },
    });
    if (!auxCount) {
      await this.prisma.accountingAuxItem.createMany({
        data: DEFAULT_AUX_ITEMS.map((item) => ({
          accountSetId: set.id,
          ...item,
          enabled: true,
        })),
      });
    }
    await this.prisma.accountSet.update({
      where: { id: set.id },
      data: {
        initializedAt: new Date(),
        accountingStandard: standard,
        startPeriod: set.startPeriod || currentPeriod(),
      },
    });
    await this.audit(
      set.id,
      user,
      'SUBJECT_INIT',
      'ACCOUNT_SET',
      String(set.id),
      `初始化科目 ${SMALL_ENTERPRISE_SUBJECTS.length} 个`,
    );
    return { accountSetId: set.id, created: SMALL_ENTERPRISE_SUBJECTS.length };
  }

  async auxItems(user: CurrentUser, query: { accountSetId: number }) {
    const set = await this.loadSet(user, query.accountSetId);
    const rows = await this.prisma.accountingAuxItem.findMany({
      where: { accountSetId: set.id },
      orderBy: [{ type: 'asc' }, { code: 'asc' }],
    });
    return rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async saveAuxItem(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const type = text(body.type).toUpperCase();
    const code = text(body.code).trim();
    const name = text(body.name).trim();
    if (!type || !code || !name)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '辅助核算类型、编码与名称必填',
      );
    const id = num(body.id);
    const row = id
      ? await this.prisma.accountingAuxItem.update({
          where: { id },
          data: { type, code, name, enabled: bool(body.enabled, true) },
        })
      : await this.prisma.accountingAuxItem.upsert({
          where: {
            accountSetId_type_code: { accountSetId: set.id, type, code },
          },
          create: {
            accountSetId: set.id,
            type,
            code,
            name,
            enabled: bool(body.enabled, true),
          },
          update: { name, enabled: bool(body.enabled, true) },
        });
    await this.audit(
      set.id,
      user,
      id ? 'AUX_UPDATE' : 'AUX_CREATE',
      'AUX',
      String(row.id),
      `${type} ${code} ${name}`,
    );
    return { ...row, createdAt: row.createdAt.toISOString() };
  }

  async removeAuxItem(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const id = num(body.id);
    const row = await this.prisma.accountingAuxItem.findFirst({
      where: { id, accountSetId: set.id },
    });
    if (!row)
      throw new BusinessException(ErrorCode.NOT_FOUND, '辅助核算项不存在');
    await this.prisma.accountingAuxItem.delete({ where: { id } });
    await this.audit(
      set.id,
      user,
      'AUX_REMOVE',
      'AUX',
      String(id),
      `${row.type} ${row.code} ${row.name}`,
    );
    return { id };
  }

  async openings(
    user: CurrentUser,
    query: { accountSetId: number; period?: string },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const period = text(query.period) || set.startPeriod || currentPeriod();
    const [rows, subjects] = await Promise.all([
      this.prisma.accountingOpeningBalance.findMany({
        where: { accountSetId: set.id, period },
        orderBy: [{ subjectCode: 'asc' }, { auxKey: 'asc' }],
      }),
      this.prisma.accountingSubject.findMany({
        where: { accountSetId: set.id },
      }),
    ]);
    const names = new Map(subjects.map((item) => [item.code, item.name]));
    return rows.map((row) => ({
      id: row.id,
      accountSetId: row.accountSetId,
      period: row.period,
      subjectCode: row.subjectCode,
      subjectName: names.get(row.subjectCode) || row.subjectCode,
      auxKey: row.auxKey,
      debit: money(row.debit),
      credit: money(row.credit),
    }));
  }

  async saveOpenings(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const period = text(body.period) || set.startPeriod || currentPeriod();
    await this.ensurePeriodOpen(set.id, period);
    const subjects = await this.prisma.accountingSubject.findMany({
      where: { accountSetId: set.id },
    });
    const subjectMap = new Map(subjects.map((item) => [item.code, item]));
    const rows = Array.isArray(body.rows) ? body.rows : [];
    let totalDebit = D(0);
    let totalCredit = D(0);
    const data = rows.map((raw) => {
      const item = record(raw as unknown);
      const code = text(item.subjectCode).trim();
      const subject = subjectMap.get(code);
      if (!subject)
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          `科目 ${code} 不存在`,
        );
      if (!subject.isLeaf)
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          `科目 ${code} 不是末级科目`,
        );
      const debit = D(item.debit);
      const credit = D(item.credit);
      if (debit.lt(0) || credit.lt(0))
        throw new BusinessException(ErrorCode.BAD_REQUEST, '期初金额不能为负');
      totalDebit = totalDebit.plus(debit);
      totalCredit = totalCredit.plus(credit);
      return {
        accountSetId: set.id,
        period,
        subjectCode: code,
        auxKey: text(item.auxKey).slice(0, 200),
        debit,
        credit,
      };
    });
    if (!totalDebit.equals(totalCredit))
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `期初借贷不平：借方 ${money(totalDebit)} / 贷方 ${money(totalCredit)}`,
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.accountingOpeningBalance.deleteMany({
        where: { accountSetId: set.id, period },
      });
      if (data.length) await tx.accountingOpeningBalance.createMany({ data });
    });
    await this.audit(
      set.id,
      user,
      'OPENING_SAVE',
      'OPENING',
      period,
      `保存期初 ${data.length} 行`,
    );
    return this.profile(user, { accountSetId: set.id });
  }

  async confirmOpenings(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const period = text(body.period) || set.startPeriod || currentPeriod();
    const rows = await this.prisma.accountingOpeningBalance.findMany({
      where: { accountSetId: set.id, period },
    });
    let debit = D(0);
    let credit = D(0);
    for (const row of rows) {
      debit = debit.plus(row.debit);
      credit = credit.plus(row.credit);
    }
    if (!debit.equals(credit))
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '期初借贷不平，不能确认',
      );
    const updated = await this.prisma.accountSet.update({
      where: { id: set.id },
      data: {
        openingConfirmedAt: new Date(),
        startPeriod: set.startPeriod || period,
      },
    });
    await this.audit(
      set.id,
      user,
      'OPENING_CONFIRM',
      'OPENING',
      period,
      '确认期初',
    );
    return this.decorateProfile(updated);
  }

  private async nextVoucherNo(
    tx: Tx,
    accountSetId: number,
    word: string,
    period: string,
  ) {
    const last = await tx.accountingVoucher.findFirst({
      where: { accountSetId, voucherWord: word, period },
      orderBy: { voucherNo: 'desc' },
      select: { voucherNo: true },
    });
    return (last?.voucherNo ?? 0) + 1;
  }

  private validateEntries(
    entries: Row[],
    subjects: Map<
      string,
      { code: string; name: string; isLeaf: boolean; auxTypes: unknown }
    >,
  ) {
    if (!Array.isArray(entries) || entries.length < 2)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '凭证至少需要两条分录',
      );
    let debit = D(0);
    let credit = D(0);
    const out = entries.map((raw, index) => {
      const line = raw || {};
      const code = text(line.subjectCode).trim();
      const subject = subjects.get(code);
      if (!subject)
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          `第 ${index + 1} 行科目 ${code} 不存在`,
        );
      if (!subject.isLeaf)
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          `第 ${index + 1} 行科目 ${code} 不是末级科目`,
        );
      const d = D(line.debit);
      const c = D(line.credit);
      if (d.lt(0) || c.lt(0))
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          `第 ${index + 1} 行借贷金额不能为负`,
        );
      if (d.isZero() && c.isZero())
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          `第 ${index + 1} 行借贷金额不能同时为 0`,
        );
      if (!d.isZero() && !c.isZero())
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          `第 ${index + 1} 行不能同时填借方和贷方`,
        );
      const aux = record(line.aux);
      for (const type of strings(subject.auxTypes)) {
        if (!aux[type])
          throw new BusinessException(
            ErrorCode.BAD_REQUEST,
            `第 ${index + 1} 行科目 ${code} 需要辅助核算：${type}`,
          );
      }
      debit = debit.plus(d);
      credit = credit.plus(c);
      return {
        lineNo: index + 1,
        summary: text(line.summary).slice(0, 200),
        subjectCode: code,
        subjectName: subject.name,
        debit: d,
        credit: c,
        aux,
        cashflowItem: text(line.cashflowItem).slice(0, 64),
      };
    });
    if (!debit.equals(credit))
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `借贷不平：借方 ${money(debit)} / 贷方 ${money(credit)}`,
      );
    if (debit.isZero())
      throw new BusinessException(ErrorCode.BAD_REQUEST, '凭证金额不能为 0');
    return out;
  }

  private async createVoucherRecord(
    tx: Tx,
    input: {
      accountSetId: number;
      voucherWord: string;
      voucherDate: string;
      summary: string;
      attachmentCount: number;
      status: string;
      source: string;
      sourceRef?: string;
      userId: string;
      entries: {
        lineNo: number;
        summary: string;
        subjectCode: string;
        subjectName: string;
        debit: Prisma.Decimal;
        credit: Prisma.Decimal;
        aux: Record<string, string>;
        cashflowItem: string;
      }[];
    },
  ) {
    const period = periodOf(input.voucherDate);
    const voucherNo = await this.nextVoucherNo(
      tx,
      input.accountSetId,
      input.voucherWord,
      period,
    );
    return tx.accountingVoucher.create({
      data: {
        accountSetId: input.accountSetId,
        voucherWord: input.voucherWord,
        voucherNo,
        period,
        voucherDate: input.voucherDate,
        summary: input.summary.slice(0, 200),
        attachmentCount: input.attachmentCount,
        status: input.status,
        source: input.source,
        sourceRef: input.sourceRef || '',
        createdBy: input.userId,
        postedBy: input.status === 'POSTED' ? input.userId : '',
        postedAt: input.status === 'POSTED' ? new Date() : null,
        entries: {
          create: input.entries.map((entry) => ({
            lineNo: entry.lineNo,
            summary: entry.summary,
            subjectCode: entry.subjectCode,
            subjectName: entry.subjectName,
            debit: entry.debit,
            credit: entry.credit,
            aux: entry.aux,
            cashflowItem: entry.cashflowItem,
          })),
        },
      },
      include: { entries: { orderBy: { lineNo: 'asc' } } },
    });
  }

  private decorateVoucher(row: {
    id: number;
    accountSetId: number;
    voucherWord: string;
    voucherNo: number;
    period: string;
    voucherDate: string;
    summary: string;
    attachmentCount: number;
    status: string;
    source: string;
    sourceRef: string;
    createdBy: string;
    postedBy: string;
    postedAt: Date | null;
    createdAt: Date;
    entries: {
      id: number;
      voucherId: number;
      lineNo: number;
      summary: string;
      subjectCode: string;
      subjectName: string;
      debit: Prisma.Decimal;
      credit: Prisma.Decimal;
      aux: unknown;
      cashflowItem: string;
    }[];
  }) {
    let debit = D(0);
    let credit = D(0);
    const entries = row.entries.map((entry) => {
      debit = debit.plus(entry.debit);
      credit = credit.plus(entry.credit);
      return {
        id: entry.id,
        voucherId: entry.voucherId,
        lineNo: entry.lineNo,
        summary: entry.summary,
        subjectCode: entry.subjectCode,
        subjectName: entry.subjectName,
        debit: money(entry.debit),
        credit: money(entry.credit),
        aux: record(entry.aux),
        cashflowItem: entry.cashflowItem,
      };
    });
    return {
      id: row.id,
      accountSetId: row.accountSetId,
      voucherWord: row.voucherWord,
      voucherNo: row.voucherNo,
      period: row.period,
      voucherDate: row.voucherDate,
      summary: row.summary,
      attachmentCount: row.attachmentCount,
      status: row.status,
      source: row.source,
      sourceRef: row.sourceRef,
      createdBy: row.createdBy,
      postedBy: row.postedBy,
      postedAt: iso(row.postedAt),
      createdAt: row.createdAt.toISOString(),
      totalDebit: money(debit),
      totalCredit: money(credit),
      entries,
    };
  }

  async vouchers(
    user: CurrentUser,
    query: {
      accountSetId: number;
      page: number;
      pageSize: number;
      period?: string;
      status?: string;
      keyword?: string;
    },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const { page, pageSize, offset } = pageParam(query.page, query.pageSize);
    const keyword = text(query.keyword).trim();
    const where = {
      accountSetId: set.id,
      ...(query.period ? { period: text(query.period) } : {}),
      ...(query.status ? { status: text(query.status) } : {}),
      ...(keyword
        ? {
            OR: [
              { summary: { contains: keyword } },
              { voucherWord: { contains: keyword } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.accountingVoucher.findMany({
        where,
        include: { entries: { orderBy: { lineNo: 'asc' } } },
        orderBy: [{ period: 'desc' }, { voucherDate: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: pageSize,
      }),
      this.prisma.accountingVoucher.count({ where }),
    ]);
    return {
      list: rows.map((row) => this.decorateVoucher(row)),
      total,
      page,
      pageSize,
    };
  }

  async voucher(user: CurrentUser, id: string) {
    const row = await this.prisma.accountingVoucher.findUnique({
      where: { id: num(id) },
      include: { entries: { orderBy: { lineNo: 'asc' } } },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '凭证不存在');
    await this.loadSet(user, row.accountSetId);
    return this.decorateVoucher(row);
  }

  async saveVoucher(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const voucherDate = text(body.voucherDate) || `${currentPeriod()}-01`;
    const period = periodOf(voucherDate);
    await this.ensurePeriodOpen(set.id, period);
    const subjects = await this.prisma.accountingSubject.findMany({
      where: { accountSetId: set.id },
    });
    const subjectMap = new Map(subjects.map((item) => [item.code, item]));
    const entries = this.validateEntries(
      Array.isArray(body.entries) ? (body.entries as Row[]) : [],
      subjectMap,
    );
    const voucherWord = text(body.voucherWord, '记').slice(0, 8) || '记';
    const status = text(body.status, 'DRAFT') === 'POSTED' ? 'POSTED' : 'DRAFT';
    const id = num(body.id);
    if (id) {
      const existing = await this.prisma.accountingVoucher.findFirst({
        where: { id, accountSetId: set.id },
      });
      if (!existing)
        throw new BusinessException(ErrorCode.NOT_FOUND, '凭证不存在');
      if (existing.status === 'POSTED')
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '已过账凭证不能修改，请先反过账',
        );
      await this.ensurePeriodOpen(set.id, existing.period);
      const row = await this.prisma.$transaction(async (tx) => {
        await tx.accountingVoucherEntry.deleteMany({
          where: { voucherId: id },
        });
        const voucherNo =
          existing.voucherWord === voucherWord && existing.period === period
            ? existing.voucherNo
            : await this.nextVoucherNo(tx, set.id, voucherWord, period);
        return tx.accountingVoucher.update({
          where: { id },
          data: {
            voucherWord,
            voucherNo,
            period,
            voucherDate,
            summary: text(body.summary).slice(0, 200),
            attachmentCount: Math.max(0, Math.floor(num(body.attachmentCount))),
            status,
            source: text(body.source, 'MANUAL'),
            sourceRef: text(body.sourceRef),
            postedBy: status === 'POSTED' ? user.userId : '',
            postedAt: status === 'POSTED' ? new Date() : null,
            entries: {
              create: entries.map((entry) => ({
                lineNo: entry.lineNo,
                summary: entry.summary,
                subjectCode: entry.subjectCode,
                subjectName: entry.subjectName,
                debit: entry.debit,
                credit: entry.credit,
                aux: entry.aux,
                cashflowItem: entry.cashflowItem,
              })),
            },
          },
          include: { entries: { orderBy: { lineNo: 'asc' } } },
        });
      });
      await this.audit(
        set.id,
        user,
        'VOUCHER_UPDATE',
        'VOUCHER',
        String(id),
        `修改凭证 ${row.voucherWord}${row.voucherNo}`,
      );
      return this.decorateVoucher(row);
    }
    const row = await this.prisma.$transaction((tx) =>
      this.createVoucherRecord(tx, {
        accountSetId: set.id,
        voucherWord,
        voucherDate,
        summary: text(body.summary).slice(0, 200),
        attachmentCount: Math.max(0, Math.floor(num(body.attachmentCount))),
        status,
        source: text(body.source, 'MANUAL'),
        sourceRef: text(body.sourceRef),
        userId: user.userId,
        entries,
      }),
    );
    await this.audit(
      set.id,
      user,
      'VOUCHER_CREATE',
      'VOUCHER',
      String(row.id),
      `新增凭证 ${row.voucherWord}${row.voucherNo}`,
    );
    return this.decorateVoucher(row);
  }

  async removeVoucher(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const id = num(body.id);
    const row = await this.prisma.accountingVoucher.findFirst({
      where: { id, accountSetId: set.id },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '凭证不存在');
    if (row.status === 'POSTED')
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '已过账凭证不能删除，请先反过账',
      );
    await this.ensurePeriodOpen(set.id, row.period);
    await this.prisma.accountingVoucher.delete({ where: { id } });
    await this.audit(
      set.id,
      user,
      'VOUCHER_REMOVE',
      'VOUCHER',
      String(id),
      `删除凭证 ${row.voucherWord}${row.voucherNo}`,
    );
    return { id };
  }

  async postVoucher(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const id = num(body.id);
    const row = await this.prisma.accountingVoucher.findFirst({
      where: { id, accountSetId: set.id },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '凭证不存在');
    await this.ensurePeriodOpen(set.id, row.period);
    if (row.status === 'POSTED') {
      const full = await this.prisma.accountingVoucher.findUnique({
        where: { id },
        include: { entries: { orderBy: { lineNo: 'asc' } } },
      });
      return this.decorateVoucher(full!);
    }
    const updated = await this.prisma.accountingVoucher.update({
      where: { id },
      data: { status: 'POSTED', postedBy: user.userId, postedAt: new Date() },
      include: { entries: { orderBy: { lineNo: 'asc' } } },
    });
    await this.audit(
      set.id,
      user,
      'VOUCHER_POST',
      'VOUCHER',
      String(id),
      `过账 ${row.voucherWord}${row.voucherNo}`,
    );
    return this.decorateVoucher(updated);
  }

  async unpostVoucher(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const id = num(body.id);
    const row = await this.prisma.accountingVoucher.findFirst({
      where: { id, accountSetId: set.id },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '凭证不存在');
    await this.ensurePeriodOpen(set.id, row.period);
    const updated = await this.prisma.accountingVoucher.update({
      where: { id },
      data: { status: 'DRAFT', postedBy: '', postedAt: null },
      include: { entries: { orderBy: { lineNo: 'asc' } } },
    });
    await this.audit(
      set.id,
      user,
      'VOUCHER_UNPOST',
      'VOUCHER',
      String(id),
      `反过账 ${row.voucherWord}${row.voucherNo}`,
    );
    return this.decorateVoucher(updated);
  }

  async importVouchers(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const errors: string[] = [];
    let created = 0;
    for (const [index, raw] of rows.entries()) {
      try {
        const item = (raw || {}) as Row;
        const entries = Array.isArray(item.entries)
          ? (item.entries as Row[])
          : [];
        await this.saveVoucher(user, {
          accountSetId: set.id,
          voucherDate: text(item.voucherDate),
          voucherWord: text(item.voucherWord, '记'),
          summary: text(item.summary),
          status: 'POSTED',
          source: 'IMPORT',
          entries,
        });
        created += 1;
      } catch (error) {
        errors.push(
          `第 ${index + 1} 行：${error instanceof Error ? error.message : '导入失败'}`,
        );
      }
    }
    return { created, errors };
  }

  private async trialBalanceRows(
    accountSetId: number,
    period: string,
  ): Promise<TrialRow[]> {
    const set = await this.prisma.accountSet.findUnique({
      where: { id: accountSetId },
      select: { startPeriod: true },
    });
    const openingPeriod =
      set?.startPeriod && set.startPeriod <= period ? set.startPeriod : period;
    return this.buildTrialRows(accountSetId, openingPeriod, period, period);
  }

  /**
   * 统一账簿取数：期初 = 启用期初余额 + 启用期至 from 之前的所有已过账发生额；
   * 本期发生额 = [from, to] 内的已过账发生额。这样跨期报表、总账、明细账、出纳
   * 与结账共用同一口径，不会把后续期间的余额算丢。
   */
  private async buildTrialRows(
    accountSetId: number,
    openingPeriod: string,
    from: string,
    to: string,
  ): Promise<TrialRow[]> {
    const [subjects, openings, prior, current] = await Promise.all([
      this.prisma.accountingSubject.findMany({
        where: { accountSetId },
        orderBy: { code: 'asc' },
      }),
      this.prisma.accountingOpeningBalance.findMany({
        where: { accountSetId, period: openingPeriod },
      }),
      this.prisma.accountingVoucherEntry.findMany({
        where: {
          voucher: {
            accountSetId,
            status: 'POSTED',
            voucherDate: {
              gte: periodStart(openingPeriod),
              lt: periodStart(from),
            },
          },
        },
        select: { subjectCode: true, debit: true, credit: true },
      }),
      this.prisma.accountingVoucherEntry.findMany({
        where: {
          voucher: {
            accountSetId,
            status: 'POSTED',
            voucherDate: {
              gte: periodStart(from),
              lte: periodEnd(to),
            },
          },
        },
        select: { subjectCode: true, debit: true, credit: true },
      }),
    ]);
    const map = new Map<string, TrialRow>();
    for (const subject of subjects) {
      map.set(subject.code, {
        code: subject.code,
        name: subject.name,
        category: subject.category,
        direction: subject.direction,
        level: subject.level,
        isLeaf: subject.isLeaf,
        openingDebit: D(0),
        openingCredit: D(0),
        periodDebit: D(0),
        periodCredit: D(0),
        closingDebit: D(0),
        closingCredit: D(0),
      });
    }
    for (const row of openings) {
      const target = map.get(row.subjectCode);
      if (!target) continue;
      target.openingDebit = target.openingDebit.plus(row.debit);
      target.openingCredit = target.openingCredit.plus(row.credit);
    }
    for (const row of prior) {
      const target = map.get(row.subjectCode);
      if (!target) continue;
      target.openingDebit = target.openingDebit.plus(row.debit);
      target.openingCredit = target.openingCredit.plus(row.credit);
    }
    for (const row of current) {
      const target = map.get(row.subjectCode);
      if (!target) continue;
      target.periodDebit = target.periodDebit.plus(row.debit);
      target.periodCredit = target.periodCredit.plus(row.credit);
    }
    for (const row of map.values()) {
      row.closingDebit = row.openingDebit.plus(row.periodDebit);
      row.closingCredit = row.openingCredit.plus(row.periodCredit);
    }
    // 父科目汇总子科目（预设为平铺，后续手工建树时同样生效）。
    const parentOf = new Map(
      subjects.map((item) => [item.code, item.parentCode]),
    );
    const ordered = [...map.values()].sort((a, b) => b.level - a.level);
    for (const row of ordered) {
      const parentCode = parentOf.get(row.code) || '';
      if (!parentCode) continue;
      const parent = map.get(parentCode);
      if (!parent) continue;
      parent.openingDebit = parent.openingDebit.plus(row.openingDebit);
      parent.openingCredit = parent.openingCredit.plus(row.openingCredit);
      parent.periodDebit = parent.periodDebit.plus(row.periodDebit);
      parent.periodCredit = parent.periodCredit.plus(row.periodCredit);
      parent.closingDebit = parent.closingDebit.plus(row.closingDebit);
      parent.closingCredit = parent.closingCredit.plus(row.closingCredit);
    }
    return [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
  }

  async trialBalance(
    user: CurrentUser,
    query: { accountSetId: number; period: string },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const rows = await this.trialBalanceRows(set.id, query.period);
    return rows.map((row) => ({
      code: row.code,
      name: row.name,
      category: row.category,
      direction: row.direction,
      level: row.level,
      isLeaf: row.isLeaf,
      openingDebit: money(row.openingDebit),
      openingCredit: money(row.openingCredit),
      periodDebit: money(row.periodDebit),
      periodCredit: money(row.periodCredit),
      closingDebit: money(row.closingDebit),
      closingCredit: money(row.closingCredit),
    }));
  }

  private subjectNet(row: TrialRow) {
    return isDebitCategory(row.category)
      ? row.closingDebit.minus(row.closingCredit)
      : row.closingCredit.minus(row.closingDebit);
  }

  private subjectPeriodNet(row: TrialRow) {
    return row.direction === 'DEBIT'
      ? row.periodDebit.minus(row.periodCredit)
      : row.periodCredit.minus(row.periodDebit);
  }

  async generalLedger(
    user: CurrentUser,
    query: {
      accountSetId: number;
      subjectCode: string;
      from?: string;
      to?: string;
    },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const subject = await this.prisma.accountingSubject.findUnique({
      where: {
        accountSetId_code: { accountSetId: set.id, code: query.subjectCode },
      },
    });
    if (!subject)
      throw new BusinessException(ErrorCode.NOT_FOUND, '科目不存在');
    const from = text(query.from) || set.startPeriod || currentPeriod();
    const to = text(query.to) || currentPeriod();
    const periods = monthRange(from, to);
    const base = await this.trialBalanceRows(set.id, from);
    const baseRow = base.find((row) => row.code === subject.code);
    let runningDebit = baseRow?.openingDebit ?? D(0);
    let runningCredit = baseRow?.openingCredit ?? D(0);
    const entries = await this.prisma.accountingVoucherEntry.findMany({
      where: {
        subjectCode: subject.code,
        voucher: {
          accountSetId: set.id,
          status: 'POSTED',
          voucherDate: { gte: periodStart(from), lte: periodEnd(to) },
        },
      },
      include: { voucher: { select: { period: true } } },
    });
    const byPeriod = new Map<
      string,
      { debit: Prisma.Decimal; credit: Prisma.Decimal }
    >();
    for (const entry of entries) {
      const key = entry.voucher.period;
      const item = byPeriod.get(key) || { debit: D(0), credit: D(0) };
      item.debit = item.debit.plus(entry.debit);
      item.credit = item.credit.plus(entry.credit);
      byPeriod.set(key, item);
    }
    const rows = periods.map((period) => {
      const item = byPeriod.get(period) || { debit: D(0), credit: D(0) };
      const openingDebit = runningDebit;
      const openingCredit = runningCredit;
      runningDebit = runningDebit.plus(item.debit);
      runningCredit = runningCredit.plus(item.credit);
      return {
        period,
        openingDebit: money(openingDebit),
        openingCredit: money(openingCredit),
        debit: money(item.debit),
        credit: money(item.credit),
        closingDebit: money(runningDebit),
        closingCredit: money(runningCredit),
      };
    });
    return {
      subjectCode: subject.code,
      subjectName: subject.name,
      direction: subject.direction,
      rows,
    };
  }

  async subsidiaryLedger(
    user: CurrentUser,
    query: {
      accountSetId: number;
      subjectCode: string;
      page: number;
      pageSize: number;
      from?: string;
      to?: string;
      auxKey?: string;
    },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const subject = await this.prisma.accountingSubject.findUnique({
      where: {
        accountSetId_code: { accountSetId: set.id, code: query.subjectCode },
      },
    });
    if (!subject)
      throw new BusinessException(ErrorCode.NOT_FOUND, '科目不存在');
    const from = text(query.from) || set.startPeriod || currentPeriod();
    const to = text(query.to) || currentPeriod();
    const base = await this.trialBalanceRows(set.id, from);
    const baseRow = base.find((row) => row.code === subject.code);
    const openingDebit = baseRow?.openingDebit ?? D(0);
    const openingCredit = baseRow?.openingCredit ?? D(0);
    const opening =
      subject.direction === 'DEBIT'
        ? openingDebit.minus(openingCredit)
        : openingCredit.minus(openingDebit);
    const all = await this.prisma.accountingVoucherEntry.findMany({
      where: {
        subjectCode: subject.code,
        voucher: {
          accountSetId: set.id,
          status: 'POSTED',
          voucherDate: { gte: periodStart(from), lte: periodEnd(to) },
        },
      },
      include: { voucher: true },
      orderBy: [
        { voucher: { voucherDate: 'asc' } },
        { voucherId: 'asc' },
        { lineNo: 'asc' },
      ],
      take: 2000,
    });
    const filtered = query.auxKey
      ? all.filter((entry) => auxKeyOf(record(entry.aux)) === query.auxKey)
      : all;
    let running = opening;
    const decorated = filtered.map((entry) => {
      running = running.plus(
        subject.direction === 'DEBIT'
          ? entry.debit.minus(entry.credit)
          : entry.credit.minus(entry.debit),
      );
      return {
        id: entry.id,
        voucherId: entry.voucherId,
        voucherNo: entry.voucher.voucherNo,
        voucherWord: entry.voucher.voucherWord,
        voucherDate: entry.voucher.voucherDate,
        period: entry.voucher.period,
        summary: entry.summary || entry.voucher.summary,
        subjectCode: entry.subjectCode,
        subjectName: entry.subjectName,
        debit: money(entry.debit),
        credit: money(entry.credit),
        balance: money(running),
        aux: record(entry.aux),
        cashflowItem: entry.cashflowItem,
        status: entry.voucher.status,
      };
    });
    const { page, pageSize } = pageParam(query.page, query.pageSize);
    const offset = (page - 1) * pageSize;
    return {
      subjectCode: subject.code,
      subjectName: subject.name,
      opening: money(opening),
      rows: decorated.slice(offset, offset + pageSize),
      total: decorated.length,
    };
  }

  async voucherSummary(
    user: CurrentUser,
    query: { accountSetId: number; from?: string; to?: string },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const from = text(query.from) || set.startPeriod || currentPeriod();
    const to = text(query.to) || currentPeriod();
    const vouchers = await this.prisma.accountingVoucher.findMany({
      where: {
        accountSetId: set.id,
        status: 'POSTED',
        voucherDate: { gte: periodStart(from), lte: periodEnd(to) },
      },
      include: { entries: true },
    });
    const map = new Map<
      string,
      {
        period: string;
        voucherWord: string;
        count: number;
        debit: Prisma.Decimal;
        credit: Prisma.Decimal;
      }
    >();
    for (const voucher of vouchers) {
      const key = `${voucher.period}|${voucher.voucherWord}`;
      const item = map.get(key) || {
        period: voucher.period,
        voucherWord: voucher.voucherWord,
        count: 0,
        debit: D(0),
        credit: D(0),
      };
      item.count += 1;
      for (const entry of voucher.entries) {
        item.debit = item.debit.plus(entry.debit);
        item.credit = item.credit.plus(entry.credit);
      }
      map.set(key, item);
    }
    return [...map.values()]
      .sort((a, b) =>
        `${a.period}${a.voucherWord}`.localeCompare(
          `${b.period}${b.voucherWord}`,
        ),
      )
      .map((item) => ({
        period: item.period,
        voucherWord: item.voucherWord,
        count: item.count,
        debit: money(item.debit),
        credit: money(item.credit),
      }));
  }

  private sumCodes(rows: Map<string, TrialRow>, codes: string[]) {
    return codes.reduce(
      (sum, code) =>
        sum.plus(rows.get(code) ? this.subjectNet(rows.get(code)!) : D(0)),
      D(0),
    );
  }

  private sumPeriodCodes(rows: Map<string, TrialRow>, codes: string[]) {
    return codes.reduce(
      (sum, code) =>
        sum.plus(
          rows.get(code) ? this.subjectPeriodNet(rows.get(code)!) : D(0),
        ),
      D(0),
    );
  }

  async report(
    user: CurrentUser,
    query: {
      accountSetId: number;
      type: string;
      period: string;
      scope?: string;
    },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const period = query.period;
    const rows = await this.trialBalanceRows(set.id, period);
    const map = new Map(rows.map((row) => [row.code, row]));
    const scope = query.scope === 'YEAR' ? 'YEAR' : 'MONTH';
    const pnlMap =
      scope === 'YEAR'
        ? new Map(
            (
              await this.periodRows(
                set.id,
                set.startPeriod || `${period.slice(0, 4)}-01`,
                period,
              )
            ).map((row) => [row.code, row]),
          )
        : map;
    if (query.type === 'balance-sheet') {
      const currentAssets = this.sumCodes(map, [
        '1001',
        '1002',
        '1012',
        '1122',
        '1123',
        '1221',
        '1403',
        '1405',
      ]);
      const nonCurrentAssets = this.sumCodes(map, [
        '1601',
        '1602',
        '1701',
        '1702',
        '1801',
      ]);
      const assets = currentAssets.plus(nonCurrentAssets);
      const liabilities = this.sumCodes(map, [
        '2001',
        '2202',
        '2203',
        '2211',
        '2221',
        '2241',
      ]);
      const equity = this.sumCodes(map, [
        '4001',
        '4002',
        '4101',
        '4103',
        '4104',
      ]);
      return {
        type: query.type,
        title: '资产负债表',
        period,
        columns: [
          { key: 'item', label: '项目' },
          { key: 'amount', label: '期末余额', align: 'right' },
        ],
        rows: [
          { item: '流动资产合计', amount: money(currentAssets) },
          { item: '非流动资产合计', amount: money(nonCurrentAssets) },
          { item: '资产总计', amount: money(assets) },
          { item: '负债合计', amount: money(liabilities) },
          { item: '所有者权益合计', amount: money(equity) },
          {
            item: '负债和所有者权益总计',
            amount: money(liabilities.plus(equity)),
          },
        ],
        note: '按科目余额实时计算；资产 = 负债 + 所有者权益。',
      };
    }
    if (query.type === 'income-statement') {
      const revenue = this.sumPeriodCodes(pnlMap, ['6001', '6051']);
      const cost = this.sumPeriodCodes(pnlMap, ['6401', '6402']);
      const tax = this.sumPeriodCodes(pnlMap, ['6403']);
      const selling = this.sumPeriodCodes(pnlMap, ['6601']);
      const admin = this.sumPeriodCodes(pnlMap, ['6602']);
      const finance = this.sumPeriodCodes(pnlMap, ['6603']);
      const investment = this.sumPeriodCodes(pnlMap, ['6111']);
      const otherIncome = this.sumPeriodCodes(pnlMap, ['6301']);
      const otherExpense = this.sumPeriodCodes(pnlMap, ['6711']);
      const incomeTax = this.sumPeriodCodes(pnlMap, ['6801']);
      const operating = revenue
        .minus(cost)
        .minus(tax)
        .minus(selling)
        .minus(admin)
        .minus(finance)
        .plus(investment);
      const totalProfit = operating.plus(otherIncome).minus(otherExpense);
      const netProfit = totalProfit.minus(incomeTax);
      return {
        type: query.type,
        title: '利润表',
        period,
        columns: [
          { key: 'item', label: '项目' },
          {
            key: 'amount',
            label: scope === 'YEAR' ? '本年累计' : '本期金额',
            align: 'right',
          },
        ],
        rows: [
          { item: '营业收入', amount: money(revenue) },
          { item: '营业成本', amount: money(cost) },
          { item: '税金及附加', amount: money(tax) },
          { item: '销售费用', amount: money(selling) },
          { item: '管理费用', amount: money(admin) },
          { item: '财务费用', amount: money(finance) },
          { item: '投资收益', amount: money(investment) },
          { item: '营业利润', amount: money(operating) },
          { item: '营业外收入', amount: money(otherIncome) },
          { item: '营业外支出', amount: money(otherExpense) },
          { item: '利润总额', amount: money(totalProfit) },
          { item: '所得税费用', amount: money(incomeTax) },
          { item: '净利润', amount: money(netProfit) },
        ],
        note:
          scope === 'YEAR'
            ? '按启用期间至本期累计计算。'
            : '按本期已过账凭证计算。',
      };
    }
    if (query.type === 'cash-flow') {
      return this.cashFlowReport(set.id, period);
    }
    if (query.type === 'expense-detail') {
      return this.expenseDetailReport(set.id, period);
    }
    if (query.type === 'department-income' || query.type === 'project-income') {
      return this.auxIncomeReport(
        set.id,
        period,
        query.type === 'department-income' ? 'DEPARTMENT' : 'PROJECT',
      );
    }
    throw new BusinessException(ErrorCode.BAD_REQUEST, '不支持的报表类型');
  }

  private async periodRows(accountSetId: number, from: string, to: string) {
    const set = await this.prisma.accountSet.findUnique({
      where: { id: accountSetId },
      select: { startPeriod: true },
    });
    const openingPeriod =
      set?.startPeriod && set.startPeriod <= from ? set.startPeriod : from;
    return this.buildTrialRows(accountSetId, openingPeriod, from, to);
  }

  private classifyCashflow(
    code: string,
    cashflowItem: string,
  ): 'OPERATING' | 'INVESTING' | 'FINANCING' | 'OTHER' {
    const item = cashflowItem.toUpperCase();
    if (
      item === 'OPERATING' ||
      item === 'INVESTING' ||
      item === 'FINANCING' ||
      item === 'OTHER'
    )
      return item;
    if (
      /^(6|5)/.test(code) ||
      ['1122', '2202', '2203', '2211', '2221', '2241'].includes(code)
    )
      return 'OPERATING';
    if (['1601', '1602', '1701', '1702', '1801'].includes(code))
      return 'INVESTING';
    if (['2001', '4001', '4002', '4101', '4104'].includes(code))
      return 'FINANCING';
    return 'OTHER';
  }

  private async cashFlowReport(accountSetId: number, period: string) {
    const vouchers = await this.prisma.accountingVoucher.findMany({
      where: { accountSetId, status: 'POSTED', period },
      include: { entries: true },
    });
    const totals = {
      OPERATING: { inflow: D(0), outflow: D(0) },
      INVESTING: { inflow: D(0), outflow: D(0) },
      FINANCING: { inflow: D(0), outflow: D(0) },
      OTHER: { inflow: D(0), outflow: D(0) },
    };
    for (const voucher of vouchers) {
      const cashEntries = voucher.entries.filter((entry) =>
        isCashSubject(entry.subjectCode),
      );
      const counterpart = voucher.entries.find(
        (entry) => !isCashSubject(entry.subjectCode),
      );
      const kind = this.classifyCashflow(
        counterpart?.subjectCode || '',
        cashEntries[0]?.cashflowItem || '',
      );
      for (const entry of cashEntries) {
        totals[kind].inflow = totals[kind].inflow.plus(entry.debit);
        totals[kind].outflow = totals[kind].outflow.plus(entry.credit);
      }
    }
    const balanceRows = await this.trialBalanceRows(accountSetId, period);
    const opening = balanceRows
      .filter((row) => isCashSubject(row.code))
      .reduce(
        (sum, row) => sum.plus(row.openingDebit.minus(row.openingCredit)),
        D(0),
      );
    const operatingNet = totals.OPERATING.inflow.minus(
      totals.OPERATING.outflow,
    );
    const investingNet = totals.INVESTING.inflow.minus(
      totals.INVESTING.outflow,
    );
    const financingNet = totals.FINANCING.inflow.minus(
      totals.FINANCING.outflow,
    );
    const otherNet = totals.OTHER.inflow.minus(totals.OTHER.outflow);
    const net = operatingNet
      .plus(investingNet)
      .plus(financingNet)
      .plus(otherNet);
    return {
      type: 'cash-flow',
      title: '现金流量表',
      period,
      columns: [
        { key: 'item', label: '项目' },
        { key: 'amount', label: '本期金额', align: 'right' },
      ],
      rows: [
        { item: '经营活动现金流入', amount: money(totals.OPERATING.inflow) },
        { item: '经营活动现金流出', amount: money(totals.OPERATING.outflow) },
        { item: '经营活动产生的现金流量净额', amount: money(operatingNet) },
        { item: '投资活动产生的现金流量净额', amount: money(investingNet) },
        { item: '筹资活动产生的现金流量净额', amount: money(financingNet) },
        { item: '其他活动产生的现金流量净额', amount: money(otherNet) },
        { item: '现金及现金等价物净增加额', amount: money(net) },
        { item: '期初现金及现金等价物余额', amount: money(opening) },
        { item: '期末现金及现金等价物余额', amount: money(opening.plus(net)) },
      ],
      note: '现金类科目发生额按对方科目或现金流量项目归集；未归类进入「其他」。',
    };
  }

  private async expenseDetailReport(accountSetId: number, period: string) {
    const entries = await this.prisma.accountingVoucherEntry.findMany({
      where: {
        voucher: { accountSetId, status: 'POSTED', period },
        subjectCode: {
          in: ['6401', '6402', '6403', '6601', '6602', '6603', '6711', '6801'],
        },
      },
    });
    const map = new Map<
      string,
      {
        subjectCode: string;
        subjectName: string;
        department: string;
        amount: Prisma.Decimal;
      }
    >();
    for (const entry of entries) {
      const aux = record(entry.aux);
      const department = aux.DEPARTMENT || '未分配';
      const key = `${entry.subjectCode}|${department}`;
      const item = map.get(key) || {
        subjectCode: entry.subjectCode,
        subjectName: entry.subjectName,
        department,
        amount: D(0),
      };
      item.amount = item.amount.plus(entry.debit.minus(entry.credit));
      map.set(key, item);
    }
    return {
      type: 'expense-detail',
      title: '费用明细表',
      period,
      columns: [
        { key: 'subject', label: '科目' },
        { key: 'department', label: '部门' },
        { key: 'amount', label: '本期金额', align: 'right' },
      ],
      rows: [...map.values()]
        .sort(
          (a, b) =>
            a.subjectCode.localeCompare(b.subjectCode) ||
            a.department.localeCompare(b.department),
        )
        .map((row) => ({
          subject: `${row.subjectCode} ${row.subjectName}`,
          department: row.department,
          amount: money(row.amount),
        })),
      note: '按费用类科目与部门辅助核算汇总。',
    };
  }

  private async auxIncomeReport(
    accountSetId: number,
    period: string,
    type: 'DEPARTMENT' | 'PROJECT',
  ) {
    const entries = await this.prisma.accountingVoucherEntry.findMany({
      where: {
        voucher: { accountSetId, status: 'POSTED', period },
        subjectCode: { in: ['6001', '6051', '6401', '6402'] },
      },
    });
    const map = new Map<
      string,
      { name: string; revenue: Prisma.Decimal; cost: Prisma.Decimal }
    >();
    for (const entry of entries) {
      const aux = record(entry.aux);
      const name = aux[type] || '未分配';
      const item = map.get(name) || { name, revenue: D(0), cost: D(0) };
      if (entry.subjectCode.startsWith('6'))
        item.revenue = item.revenue.plus(entry.credit.minus(entry.debit));
      else item.cost = item.cost.plus(entry.debit.minus(entry.credit));
      map.set(name, item);
    }
    return {
      type: type === 'DEPARTMENT' ? 'department-income' : 'project-income',
      title: type === 'DEPARTMENT' ? '部门利润表' : '项目利润表',
      period,
      columns: [
        { key: 'name', label: type === 'DEPARTMENT' ? '部门' : '项目' },
        { key: 'revenue', label: '收入', align: 'right' },
        { key: 'cost', label: '成本', align: 'right' },
        { key: 'profit', label: '毛利', align: 'right' },
      ],
      rows: [...map.values()].map((row) => ({
        name: row.name,
        revenue: money(row.revenue),
        cost: money(row.cost),
        profit: money(row.revenue.minus(row.cost)),
      })),
      note: '按收入/成本科目的辅助核算维度汇总。',
    };
  }

  async closingPreview(
    user: CurrentUser,
    query: { accountSetId: number; period: string },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const period = query.period;
    const [rows, unposted, periodRow] = await Promise.all([
      this.trialBalanceRows(set.id, period),
      this.prisma.accountingVoucher.count({
        where: { accountSetId: set.id, period, status: 'DRAFT' },
      }),
      this.prisma.accountingPeriod.findUnique({
        where: { accountSetId_period: { accountSetId: set.id, period } },
      }),
    ]);
    const lines = rows
      .filter((row) => row.isLeaf && /^[56]/.test(row.code))
      .map((row) => {
        const net = this.subjectPeriodNet(row);
        return {
          subjectCode: row.code,
          subjectName: row.name,
          direction: row.direction,
          amount: money(net),
          raw: net,
        };
      })
      .filter((row) => !row.raw.isZero());
    let revenue = D(0);
    let expense = D(0);
    for (const row of lines) {
      if (row.direction === 'CREDIT') revenue = revenue.plus(row.raw);
      else expense = expense.plus(row.raw);
    }
    const blockers: string[] = [];
    if (unposted) blockers.push(`本期还有 ${unposted} 张未过账凭证`);
    if (periodRow?.status === 'CLOSED') blockers.push('本期已结账');
    return {
      accountSetId: set.id,
      period,
      closable: blockers.length === 0,
      blockers,
      unposted,
      revenue: money(revenue),
      expense: money(expense),
      profit: money(revenue.minus(expense)),
      lines: lines.map((row) => ({
        subjectCode: row.subjectCode,
        subjectName: row.subjectName,
        direction: row.direction,
        amount: row.amount,
      })),
    };
  }

  async closePeriod(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const period = text(body.period);
    if (!period)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '请选择结账期间');
    await this.ensurePeriodOpen(set.id, period);
    const preview = await this.closingPreview(user, {
      accountSetId: set.id,
      period,
    });
    if (!preview.closable)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        preview.blockers.join('；') || '本期不能结账',
      );
    const rows = await this.trialBalanceRows(set.id, period);
    const lines = rows
      .filter((row) => row.isLeaf && /^[56]/.test(row.code))
      .map((row) => ({ row, net: this.subjectPeriodNet(row) }))
      .filter((item) => !item.net.isZero());
    const entries: {
      lineNo: number;
      summary: string;
      subjectCode: string;
      subjectName: string;
      debit: Prisma.Decimal;
      credit: Prisma.Decimal;
      aux: Record<string, string>;
      cashflowItem: string;
    }[] = [];
    let no = 1;
    for (const { row, net } of lines) {
      const summary = `结转${row.name}`;
      if (row.direction === 'CREDIT') {
        entries.push({
          lineNo: no++,
          summary,
          subjectCode: row.code,
          subjectName: row.name,
          debit: net,
          credit: D(0),
          aux: {},
          cashflowItem: '',
        });
        entries.push({
          lineNo: no++,
          summary,
          subjectCode: '4103',
          subjectName: '本年利润',
          debit: D(0),
          credit: net,
          aux: {},
          cashflowItem: '',
        });
      } else {
        entries.push({
          lineNo: no++,
          summary,
          subjectCode: '4103',
          subjectName: '本年利润',
          debit: net,
          credit: D(0),
          aux: {},
          cashflowItem: '',
        });
        entries.push({
          lineNo: no++,
          summary,
          subjectCode: row.code,
          subjectName: row.name,
          debit: D(0),
          credit: net,
          aux: {},
          cashflowItem: '',
        });
      }
    }
    const voucher = await this.prisma.$transaction(async (tx) => {
      let closingVoucherId = 0;
      if (entries.length) {
        const created = await this.createVoucherRecord(tx, {
          accountSetId: set.id,
          voucherWord: '记',
          voucherDate: periodEnd(period),
          summary: '结转本期损益',
          attachmentCount: 0,
          status: 'POSTED',
          source: 'CLOSING',
          userId: user.userId,
          entries,
        });
        closingVoucherId = created.id;
      }
      await tx.accountingPeriod.upsert({
        where: { accountSetId_period: { accountSetId: set.id, period } },
        create: {
          accountSetId: set.id,
          period,
          status: 'CLOSED',
          closedBy: user.userId,
          closedAt: new Date(),
          closingVoucherId,
        },
        update: {
          status: 'CLOSED',
          closedBy: user.userId,
          closedAt: new Date(),
          closingVoucherId,
        },
      });
      await tx.accountSet.update({
        where: { id: set.id },
        data: {
          lockedPeriod:
            set.lockedPeriod && set.lockedPeriod > period
              ? set.lockedPeriod
              : period,
        },
      });
      return closingVoucherId;
    });
    await this.audit(
      set.id,
      user,
      'PERIOD_CLOSE',
      'PERIOD',
      period,
      `结账${voucher ? `，结转凭证 ${voucher}` : ''}`,
    );
    return { ...preview, closingVoucherId: voucher };
  }

  async unclosePeriod(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const period = text(body.period);
    const periodRow = await this.prisma.accountingPeriod.findUnique({
      where: { accountSetId_period: { accountSetId: set.id, period } },
    });
    if (!periodRow || periodRow.status !== 'CLOSED')
      throw new BusinessException(ErrorCode.BAD_REQUEST, '本期未结账');
    await this.prisma.$transaction(async (tx) => {
      if (periodRow.closingVoucherId) {
        const closing = await tx.accountingVoucher.findUnique({
          where: { id: periodRow.closingVoucherId },
          include: { entries: true },
        });
        if (closing) {
          await this.createVoucherRecord(tx, {
            accountSetId: set.id,
            voucherWord: '记',
            voucherDate: periodEnd(period),
            summary: `反结转 ${period}`,
            attachmentCount: 0,
            status: 'POSTED',
            source: 'CLOSING',
            userId: user.userId,
            entries: closing.entries.map((entry) => ({
              lineNo: entry.lineNo,
              summary: `反结转 ${entry.summary}`,
              subjectCode: entry.subjectCode,
              subjectName: entry.subjectName,
              debit: entry.credit,
              credit: entry.debit,
              aux: record(entry.aux),
              cashflowItem: entry.cashflowItem,
            })),
          });
        }
      }
      await tx.accountingPeriod.update({
        where: { accountSetId_period: { accountSetId: set.id, period } },
        data: {
          status: 'OPEN',
          closedBy: '',
          closedAt: null,
          closingVoucherId: 0,
        },
      });
      const closed = await tx.accountingPeriod.findMany({
        where: { accountSetId: set.id, status: 'CLOSED' },
        orderBy: { period: 'desc' },
        take: 1,
      });
      await tx.accountSet.update({
        where: { id: set.id },
        data: { lockedPeriod: closed[0]?.period || '' },
      });
    });
    await this.audit(
      set.id,
      user,
      'PERIOD_UNCLOSE',
      'PERIOD',
      period,
      '反结账',
    );
    return this.closingPreview(user, { accountSetId: set.id, period });
  }

  async cashJournal(
    user: CurrentUser,
    query: { accountSetId: number; period?: string; bankAccount?: string },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const period = text(query.period) || currentPeriod();
    const entries = await this.prisma.accountingVoucherEntry.findMany({
      where: {
        subjectCode: { in: ['1001', '1002', '1012'] },
        voucher: { accountSetId: set.id, period, status: 'POSTED' },
      },
      include: { voucher: true },
      orderBy: [
        { voucher: { voucherDate: 'asc' } },
        { voucherId: 'asc' },
        { lineNo: 'asc' },
      ],
      take: 1000,
    });
    const balanceRows = await this.trialBalanceRows(set.id, period);
    let running = balanceRows
      .filter((row) => isCashSubject(row.code))
      .reduce(
        (sum, row) => sum.plus(row.openingDebit.minus(row.openingCredit)),
        D(0),
      );
    return entries
      .map((entry) => {
        const aux = record(entry.aux);
        const bankAccount =
          aux.BANK_ACCOUNT || (entry.subjectCode === '1001' ? '现金' : '');
        running = running.plus(entry.debit.minus(entry.credit));
        return {
          id: entry.id,
          voucherId: entry.voucherId,
          voucherNo: entry.voucher.voucherNo,
          voucherWord: entry.voucher.voucherWord,
          voucherDate: entry.voucher.voucherDate,
          period: entry.voucher.period,
          summary: entry.summary || entry.voucher.summary,
          subjectCode: entry.subjectCode,
          subjectName: entry.subjectName,
          bankAccount,
          debit: money(entry.debit),
          credit: money(entry.credit),
          balance: money(running),
        };
      })
      .filter(
        (row) => !query.bankAccount || row.bankAccount === query.bankAccount,
      );
  }

  async transfer(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const date = text(body.date) || `${currentPeriod()}-01`;
    const from = text(body.fromSubjectCode);
    const to = text(body.toSubjectCode);
    const amount = D(body.amount);
    if (amount.lte(0))
      throw new BusinessException(ErrorCode.BAD_REQUEST, '转账金额必须大于 0');
    if (!from || !to || from === to)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '请选择不同的转出与转入科目',
      );
    const subjects = await this.prisma.accountingSubject.findMany({
      where: { accountSetId: set.id },
    });
    const map = new Map(subjects.map((item) => [item.code, item]));
    if (!map.get(from) || !map.get(to))
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '转出或转入科目不存在',
      );
    const voucher = await this.saveVoucher(user, {
      accountSetId: set.id,
      voucherDate: date,
      summary: text(body.summary, '内部转账'),
      status: 'POSTED',
      source: 'TRANSFER',
      entries: [
        {
          summary: '内部转账',
          subjectCode: from,
          debit: 0,
          credit: Number(amount),
        },
        {
          summary: '内部转账',
          subjectCode: to,
          debit: Number(amount),
          credit: 0,
        },
      ],
    });
    return voucher;
  }

  async overview(user: CurrentUser, query: { accountSetId: number }) {
    const set = await this.loadSet(user, query.accountSetId);
    const period = currentPeriod();
    const rows = await this.trialBalanceRows(set.id, period);
    const map = new Map(rows.map((row) => [row.code, row]));
    const assets = this.sumCodes(map, [
      '1001',
      '1002',
      '1012',
      '1122',
      '1123',
      '1221',
      '1403',
      '1405',
      '1601',
      '1602',
      '1701',
      '1702',
      '1801',
    ]);
    const liabilities = this.sumCodes(map, [
      '2001',
      '2202',
      '2203',
      '2211',
      '2221',
      '2241',
    ]);
    const revenue = this.sumPeriodCodes(map, ['6001', '6051', '6111', '6301']);
    const expense = this.sumPeriodCodes(map, [
      '6401',
      '6402',
      '6403',
      '6601',
      '6602',
      '6603',
      '6711',
      '6801',
    ]);
    const cashBalance = this.sumCodes(map, ['1001', '1002', '1012']);
    const [unposted, periodRow, recent, trendRows] = await Promise.all([
      this.prisma.accountingVoucher.count({
        where: { accountSetId: set.id, period, status: 'DRAFT' },
      }),
      this.prisma.accountingPeriod.findUnique({
        where: { accountSetId_period: { accountSetId: set.id, period } },
      }),
      this.prisma.accountingVoucher.findMany({
        where: { accountSetId: set.id },
        include: { entries: { orderBy: { lineNo: 'asc' } } },
        orderBy: [{ voucherDate: 'desc' }, { id: 'desc' }],
        take: 5,
      }),
      this.prisma.accountingVoucherEntry.findMany({
        where: {
          subjectCode: { in: ['1001', '1002', '1012'] },
          voucher: {
            accountSetId: set.id,
            status: 'POSTED',
            period: { in: monthsBack(period, 6) },
          },
        },
        include: { voucher: { select: { period: true } } },
      }),
    ]);
    const trend = new Map<
      string,
      { income: Prisma.Decimal; expense: Prisma.Decimal }
    >();
    for (const row of trendRows) {
      const item = trend.get(row.voucher.period) || {
        income: D(0),
        expense: D(0),
      };
      item.income = item.income.plus(row.debit);
      item.expense = item.expense.plus(row.credit);
      trend.set(row.voucher.period, item);
    }
    return {
      accountSetId: set.id,
      period,
      initialized: Boolean(set.initializedAt),
      openingConfirmed: Boolean(set.openingConfirmedAt),
      assets: money(assets),
      liabilities: money(liabilities),
      revenue: money(revenue),
      profit: money(revenue.minus(expense)),
      cashBalance: money(cashBalance),
      unpostedVouchers: unposted,
      pendingClosing: periodRow?.status !== 'CLOSED',
      lockedPeriod: set.lockedPeriod,
      recentVouchers: recent.map((row) => this.decorateVoucher(row)),
      cashTrend: monthsBack(period, 6).map((item) => ({
        period: item,
        income: money(trend.get(item)?.income || D(0)),
        expense: money(trend.get(item)?.expense || D(0)),
      })),
    };
  }

  async assets(
    user: CurrentUser,
    query: { accountSetId: number; page: number; pageSize: number },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const { page, pageSize, offset } = pageParam(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      this.prisma.accountingFixedAsset.findMany({
        where: { accountSetId: set.id },
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        skip: offset,
        take: pageSize,
      }),
      this.prisma.accountingFixedAsset.count({
        where: { accountSetId: set.id },
      }),
    ]);
    return {
      list: rows.map((row) => this.decorateAsset(row)),
      total,
      page,
      pageSize,
    };
  }

  private decorateAsset(row: {
    id: number;
    accountSetId: number;
    code: string;
    name: string;
    category: string;
    department: string;
    originalValue: Prisma.Decimal;
    salvageRate: Prisma.Decimal;
    usefulLifeMonths: number;
    startDate: string;
    method: string;
    accumulatedDepreciation: Prisma.Decimal;
    status: string;
    note: string;
    createdAt: Date;
  }) {
    const depreciable = row.originalValue
      .times(D(100).minus(row.salvageRate))
      .div(100);
    const monthly =
      row.usefulLifeMonths > 0
        ? depreciable.div(row.usefulLifeMonths).toDecimalPlaces(2)
        : D(0);
    return {
      id: row.id,
      accountSetId: row.accountSetId,
      code: row.code,
      name: row.name,
      category: row.category,
      department: row.department,
      originalValue: money(row.originalValue),
      salvageRate: money(row.salvageRate),
      usefulLifeMonths: row.usefulLifeMonths,
      startDate: row.startDate,
      method: row.method,
      accumulatedDepreciation: money(row.accumulatedDepreciation),
      netValue: money(row.originalValue.minus(row.accumulatedDepreciation)),
      monthlyDepreciation: money(monthly),
      status: row.status,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async saveAsset(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const code = text(body.code).trim();
    const name = text(body.name).trim();
    const originalValue = D(body.originalValue);
    const usefulLifeMonths = Math.floor(num(body.usefulLifeMonths));
    if (!code || !name)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '资产编码与名称必填');
    if (originalValue.lte(0))
      throw new BusinessException(ErrorCode.BAD_REQUEST, '资产原值必须大于 0');
    if (usefulLifeMonths <= 0)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '使用年限必须大于 0');
    const data = {
      accountSetId: set.id,
      code,
      name,
      category: text(body.category),
      department: text(body.department),
      originalValue,
      salvageRate: D(body.salvageRate ?? 5),
      usefulLifeMonths,
      startDate: text(body.startDate) || `${currentPeriod()}-01`,
      method: 'STRAIGHT_LINE',
      status: text(body.status, 'IN_USE'),
      note: text(body.note).slice(0, 500),
    };
    const id = num(body.id);
    const row = id
      ? await this.prisma.accountingFixedAsset.update({ where: { id }, data })
      : await this.prisma.accountingFixedAsset.upsert({
          where: { accountSetId_code: { accountSetId: set.id, code } },
          create: data,
          update: data,
        });
    await this.audit(
      set.id,
      user,
      id ? 'ASSET_UPDATE' : 'ASSET_CREATE',
      'ASSET',
      String(row.id),
      `${code} ${name}`,
    );
    return this.decorateAsset(row);
  }

  async removeAsset(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const id = num(body.id);
    const row = await this.prisma.accountingFixedAsset.findFirst({
      where: { id, accountSetId: set.id },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '资产不存在');
    const used = await this.prisma.accountingDepreciation.count({
      where: { assetId: id },
    });
    if (used)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '资产已计提折旧，不能删除，可改为处置状态',
      );
    await this.prisma.accountingFixedAsset.delete({ where: { id } });
    await this.audit(
      set.id,
      user,
      'ASSET_REMOVE',
      'ASSET',
      String(id),
      row.name,
    );
    return { id };
  }

  async depreciate(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const period = text(body.period) || currentPeriod();
    await this.ensurePeriodOpen(set.id, period);
    const expenseCode = text(body.expenseSubjectCode, '6602');
    const assets = await this.prisma.accountingFixedAsset.findMany({
      where: {
        accountSetId: set.id,
        status: 'IN_USE',
        startDate: { lte: periodEnd(period) },
      },
    });
    const existing = await this.prisma.accountingDepreciation.findMany({
      where: { accountSetId: set.id, period },
      select: { assetId: true },
    });
    const done = new Set(existing.map((row) => row.assetId));
    const pending = assets.filter((asset) => !done.has(asset.id));
    let amount = D(0);
    const items: { assetId: number; amount: Prisma.Decimal }[] = [];
    for (const asset of pending) {
      const depreciable = asset.originalValue
        .times(D(100).minus(asset.salvageRate))
        .div(100);
      const remaining = depreciable.minus(asset.accumulatedDepreciation);
      if (remaining.lte(0)) continue;
      const monthly = depreciable
        .div(asset.usefulLifeMonths)
        .toDecimalPlaces(2);
      const current = monthly.gt(remaining) ? remaining : monthly;
      if (current.lte(0)) continue;
      amount = amount.plus(current);
      items.push({ assetId: asset.id, amount: current });
    }
    if (!items.length)
      return { period, count: 0, amount: '0.00', voucherId: 0 };
    const voucher = await this.prisma.$transaction(async (tx) => {
      const created = await this.createVoucherRecord(tx, {
        accountSetId: set.id,
        voucherWord: '记',
        voucherDate: periodEnd(period),
        summary: `计提 ${period} 折旧`,
        attachmentCount: 0,
        status: 'POSTED',
        source: 'ASSET',
        userId: user.userId,
        entries: [
          {
            lineNo: 1,
            summary: '计提折旧',
            subjectCode: expenseCode,
            subjectName: '折旧费用',
            debit: amount,
            credit: D(0),
            aux: {},
            cashflowItem: '',
          },
          {
            lineNo: 2,
            summary: '计提折旧',
            subjectCode: '1602',
            subjectName: '累计折旧',
            debit: D(0),
            credit: amount,
            aux: {},
            cashflowItem: '',
          },
        ],
      });
      for (const item of items) {
        await tx.accountingDepreciation.create({
          data: {
            accountSetId: set.id,
            assetId: item.assetId,
            period,
            amount: item.amount,
            voucherId: created.id,
          },
        });
        await tx.accountingFixedAsset.update({
          where: { id: item.assetId },
          data: { accumulatedDepreciation: { increment: item.amount } },
        });
      }
      return created;
    });
    await this.audit(
      set.id,
      user,
      'ASSET_DEPRECIATE',
      'PERIOD',
      period,
      `计提 ${items.length} 项，金额 ${money(amount)}`,
    );
    return {
      period,
      count: items.length,
      amount: money(amount),
      voucherId: voucher.id,
    };
  }

  async salarySheets(
    user: CurrentUser,
    query: { accountSetId: number; page: number; pageSize: number },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const { page, pageSize, offset } = pageParam(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      this.prisma.accountingSalarySheet.findMany({
        where: { accountSetId: set.id },
        include: { _count: { select: { items: true } } },
        orderBy: { period: 'desc' },
        skip: offset,
        take: pageSize,
      }),
      this.prisma.accountingSalarySheet.count({
        where: { accountSetId: set.id },
      }),
    ]);
    return {
      list: rows.map((row) => ({
        id: row.id,
        accountSetId: row.accountSetId,
        period: row.period,
        status: row.status,
        totalGross: money(row.totalGross),
        totalSocial: money(row.totalSocial),
        totalIit: money(row.totalIit),
        totalNet: money(row.totalNet),
        voucherId: row.voucherId,
        itemCount: row._count.items,
      })),
      total,
      page,
      pageSize,
    };
  }

  async salarySheet(
    user: CurrentUser,
    query: { accountSetId: number; period: string },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const row = await this.prisma.accountingSalarySheet.findUnique({
      where: {
        accountSetId_period: { accountSetId: set.id, period: query.period },
      },
      include: { items: { orderBy: { id: 'asc' } } },
    });
    if (!row) return null;
    return {
      id: row.id,
      accountSetId: row.accountSetId,
      period: row.period,
      status: row.status,
      totalGross: money(row.totalGross),
      totalSocial: money(row.totalSocial),
      totalIit: money(row.totalIit),
      totalNet: money(row.totalNet),
      voucherId: row.voucherId,
      items: row.items.map((item) => ({
        id: item.id,
        employeeName: item.employeeName,
        department: item.department,
        gross: money(item.gross),
        social: money(item.social),
        housingFund: money(item.housingFund),
        iit: money(item.iit),
        net: money(item.net),
        note: item.note,
      })),
    };
  }

  async saveSalarySheet(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const period = text(body.period) || currentPeriod();
    await this.ensurePeriodOpen(set.id, period);
    const rawItems = Array.isArray(body.items) ? body.items : [];
    let totalGross = D(0);
    let totalSocial = D(0);
    let totalIit = D(0);
    let totalNet = D(0);
    const items = rawItems.map((raw) => {
      const item = record(raw as unknown);
      const gross = D(item.gross);
      const social = D(item.social);
      const housingFund = D(item.housingFund);
      const iit = D(item.iit);
      const net = gross.minus(social).minus(housingFund).minus(iit);
      if (gross.lt(0) || net.lt(0))
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '工资应发与实发不能为负',
        );
      totalGross = totalGross.plus(gross);
      totalSocial = totalSocial.plus(social).plus(housingFund);
      totalIit = totalIit.plus(iit);
      totalNet = totalNet.plus(net);
      return {
        employeeName: text(item.employeeName).slice(0, 80),
        department: text(item.department).slice(0, 64),
        gross,
        social,
        housingFund,
        iit,
        net,
        note: text(item.note).slice(0, 200),
      };
    });
    const sheet = await this.prisma.$transaction(async (tx) => {
      const row = await tx.accountingSalarySheet.upsert({
        where: { accountSetId_period: { accountSetId: set.id, period } },
        create: {
          accountSetId: set.id,
          period,
          status: 'DRAFT',
          totalGross,
          totalSocial,
          totalIit,
          totalNet,
        },
        update: {
          status: 'DRAFT',
          totalGross,
          totalSocial,
          totalIit,
          totalNet,
        },
      });
      await tx.accountingSalaryItem.deleteMany({ where: { sheetId: row.id } });
      if (items.length) {
        await tx.accountingSalaryItem.createMany({
          data: items.map((item) => ({ sheetId: row.id, ...item })),
        });
      }
      return row;
    });
    await this.audit(
      set.id,
      user,
      'SALARY_SAVE',
      'SALARY',
      period,
      `保存工资表 ${items.length} 人`,
    );
    return this.salarySheet(user, {
      accountSetId: set.id,
      period: sheet.period,
    });
  }

  async generateSalaryVoucher(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const period = text(body.period) || currentPeriod();
    await this.ensurePeriodOpen(set.id, period);
    const sheet = await this.prisma.accountingSalarySheet.findUnique({
      where: { accountSetId_period: { accountSetId: set.id, period } },
      include: { items: true },
    });
    if (!sheet || !sheet.items.length)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '本期没有工资表数据');
    if (sheet.voucherId)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '本期工资凭证已生成');
    const expenseCode = text(body.expenseSubjectCode, '6602');
    const gross = sheet.totalGross;
    const social = sheet.totalSocial;
    const iit = sheet.totalIit;
    const net = sheet.totalNet;
    const entries: {
      lineNo: number;
      summary: string;
      subjectCode: string;
      subjectName: string;
      debit: Prisma.Decimal;
      credit: Prisma.Decimal;
      aux: Record<string, string>;
      cashflowItem: string;
    }[] = [
      {
        lineNo: 1,
        summary: '计提工资',
        subjectCode: expenseCode,
        subjectName: '工资费用',
        debit: gross,
        credit: D(0),
        aux: {},
        cashflowItem: '',
      },
      {
        lineNo: 2,
        summary: '计提工资',
        subjectCode: '2211',
        subjectName: '应付职工薪酬',
        debit: D(0),
        credit: gross,
        aux: {},
        cashflowItem: '',
      },
      {
        lineNo: 3,
        summary: '发放工资',
        subjectCode: '2211',
        subjectName: '应付职工薪酬',
        debit: gross,
        credit: D(0),
        aux: {},
        cashflowItem: '',
      },
    ];
    if (iit.gt(0))
      entries.push({
        lineNo: 4,
        summary: '代扣个税',
        subjectCode: '2221',
        subjectName: '应交税费',
        debit: D(0),
        credit: iit,
        aux: {},
        cashflowItem: '',
      });
    if (social.gt(0))
      entries.push({
        lineNo: 5,
        summary: '代扣社保公积金',
        subjectCode: '2241',
        subjectName: '其他应付款',
        debit: D(0),
        credit: social,
        aux: {},
        cashflowItem: '',
      });
    if (net.gt(0))
      entries.push({
        lineNo: 6,
        summary: '实发工资',
        subjectCode: '1002',
        subjectName: '银行存款',
        debit: D(0),
        credit: net,
        aux: { BANK_ACCOUNT: '01' },
        cashflowItem: '',
      });
    const voucher = await this.prisma.$transaction(async (tx) => {
      const created = await this.createVoucherRecord(tx, {
        accountSetId: set.id,
        voucherWord: '记',
        voucherDate: periodEnd(period),
        summary: `计提并发放 ${period} 工资`,
        attachmentCount: 0,
        status: 'POSTED',
        source: 'PAYROLL',
        userId: user.userId,
        entries,
      });
      await tx.accountingSalarySheet.update({
        where: { id: sheet.id },
        data: { voucherId: created.id, status: 'CONFIRMED' },
      });
      return created;
    });
    await this.audit(
      set.id,
      user,
      'SALARY_VOUCHER',
      'SALARY',
      period,
      `生成工资凭证 ${voucher.id}`,
    );
    return this.decorateVoucher(voucher);
  }

  async budgets(
    user: CurrentUser,
    query: { accountSetId: number; year?: number },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const year = query.year || new Date().getFullYear();
    const [rows, subjects] = await Promise.all([
      this.prisma.accountingBudget.findMany({
        where: { accountSetId: set.id, year },
        orderBy: [
          { periodType: 'asc' },
          { period: 'asc' },
          { subjectCode: 'asc' },
        ],
      }),
      this.prisma.accountingSubject.findMany({
        where: { accountSetId: set.id },
      }),
    ]);
    const names = new Map(subjects.map((item) => [item.code, item.name]));
    return rows.map((row) => ({
      id: row.id,
      accountSetId: row.accountSetId,
      year: row.year,
      periodType: row.periodType,
      period: row.period,
      subjectCode: row.subjectCode,
      subjectName: names.get(row.subjectCode) || row.subjectCode,
      department: row.department,
      amount: money(row.amount),
      note: row.note,
    }));
  }

  async saveBudget(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const subjectCode = text(body.subjectCode);
    const subject = await this.prisma.accountingSubject.findUnique({
      where: { accountSetId_code: { accountSetId: set.id, code: subjectCode } },
    });
    if (!subject)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '预算科目不存在');
    const data = {
      accountSetId: set.id,
      year: Math.floor(num(body.year, new Date().getFullYear())),
      periodType: text(body.periodType, 'MONTH'),
      period: text(body.period),
      subjectCode,
      department: text(body.department),
      amount: D(body.amount),
      note: text(body.note).slice(0, 200),
    };
    const id = num(body.id);
    const row = id
      ? await this.prisma.accountingBudget.update({ where: { id }, data })
      : await this.prisma.accountingBudget.create({ data });
    await this.audit(
      set.id,
      user,
      id ? 'BUDGET_UPDATE' : 'BUDGET_CREATE',
      'BUDGET',
      String(row.id),
      `${subjectCode} ${data.period}`,
    );
    return {
      id: row.id,
      accountSetId: row.accountSetId,
      year: row.year,
      periodType: row.periodType,
      period: row.period,
      subjectCode: row.subjectCode,
      subjectName: subject.name,
      department: row.department,
      amount: money(row.amount),
      note: row.note,
    };
  }

  async removeBudget(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const id = num(body.id);
    const row = await this.prisma.accountingBudget.findFirst({
      where: { id, accountSetId: set.id },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '预算不存在');
    await this.prisma.accountingBudget.delete({ where: { id } });
    await this.audit(
      set.id,
      user,
      'BUDGET_REMOVE',
      'BUDGET',
      String(id),
      `${row.subjectCode} ${row.period}`,
    );
    return { id };
  }

  async budgetVariance(
    user: CurrentUser,
    query: { accountSetId: number; year: number },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const year = query.year || new Date().getFullYear();
    const [budgets, subjects, entries] = await Promise.all([
      this.prisma.accountingBudget.findMany({
        where: { accountSetId: set.id, year },
      }),
      this.prisma.accountingSubject.findMany({
        where: { accountSetId: set.id },
      }),
      this.prisma.accountingVoucherEntry.findMany({
        where: {
          voucher: {
            accountSetId: set.id,
            status: 'POSTED',
            voucherDate: { gte: `${year}-01-01`, lte: `${year}-12-31` },
          },
        },
        select: {
          subjectCode: true,
          debit: true,
          credit: true,
          aux: true,
          voucher: { select: { period: true } },
        },
      }),
    ]);
    const names = new Map(subjects.map((item) => [item.code, item.name]));
    const actual = new Map<string, Prisma.Decimal>();
    for (const entry of entries) {
      const aux = record(entry.aux);
      const department = aux.DEPARTMENT || '';
      const period = entry.voucher.period;
      const amount = entry.debit.minus(entry.credit);
      actual.set(
        `${period}|${entry.subjectCode}|${department}`,
        (
          actual.get(`${period}|${entry.subjectCode}|${department}`) || D(0)
        ).plus(amount),
      );
      actual.set(
        `${year}|${entry.subjectCode}|${department}`,
        (actual.get(`${year}|${entry.subjectCode}|${department}`) || D(0)).plus(
          amount,
        ),
      );
    }
    return budgets
      .map((row) => {
        const key =
          row.periodType === 'YEAR'
            ? `${year}|${row.subjectCode}|${row.department}`
            : `${row.period}|${row.subjectCode}|${row.department}`;
        const used = actual.get(key) || D(0);
        const variance = row.amount.minus(used);
        return {
          id: row.id,
          year: row.year,
          periodType: row.periodType,
          period: row.period,
          subjectCode: row.subjectCode,
          subjectName: names.get(row.subjectCode) || row.subjectCode,
          department: row.department,
          budget: money(row.amount),
          actual: money(used),
          variance: money(variance),
          rate: row.amount.isZero()
            ? '0.00'
            : used.div(row.amount).times(100).toDecimalPlaces(2).toFixed(2),
        };
      })
      .sort(
        (a, b) =>
          a.period.localeCompare(b.period) ||
          a.subjectCode.localeCompare(b.subjectCode),
      );
  }

  async archives(
    user: CurrentUser,
    query: {
      accountSetId: number;
      page: number;
      pageSize: number;
      category?: string;
    },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const { page, pageSize, offset } = pageParam(query.page, query.pageSize);
    const where = {
      accountSetId: set.id,
      ...(query.category ? { category: query.category } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.accountingArchive.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: offset,
        take: pageSize,
      }),
      this.prisma.accountingArchive.count({ where }),
    ]);
    return {
      list: rows.map((row) => ({
        id: row.id,
        accountSetId: row.accountSetId,
        category: row.category,
        title: row.title,
        period: row.period,
        fileName: row.fileName,
        fileUrl: row.fileUrl,
        sizeBytes: row.sizeBytes,
        mime: row.mime,
        uploadedBy: row.uploadedBy,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  async uploadArchive(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const category = text(body.category, 'OTHER').toUpperCase();
    const title = text(body.title).trim();
    const fileName = text(body.fileName).trim();
    if (!title || !fileName)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '档案标题与文件名必填',
      );
    const bytes = decodeBase64File(body.base64, 20 * 1024 * 1024, '电子档案');
    const key = `accounting/${set.id}/${category}/${randomUUID()}-${fileName.replace(/[^\w.\-\u4e00-\u9fa5]/g, '_')}`;
    const uploaded = await this.systemAsset.put({
      ownerUserId: user.userId,
      path: key,
      bytes,
      name: fileName,
      assetType: 'file',
      bizRef: `account-set:${set.id}`,
      labels: ['accounting-archive', category],
    });
    const row = await this.prisma.accountingArchive.create({
      data: {
        accountSetId: set.id,
        category,
        title: title.slice(0, 200),
        period: text(body.period),
        fileName: fileName.slice(0, 200),
        fileKey: uploaded.key,
        fileUrl: uploaded.url,
        sizeBytes: uploaded.size,
        mime: text(body.mime).slice(0, 120),
        uploadedBy: user.userId,
      },
    });
    await this.audit(
      set.id,
      user,
      'ARCHIVE_UPLOAD',
      'ARCHIVE',
      String(row.id),
      title,
    );
    return {
      id: row.id,
      accountSetId: row.accountSetId,
      category: row.category,
      title: row.title,
      period: row.period,
      fileName: row.fileName,
      fileUrl: row.fileUrl,
      sizeBytes: row.sizeBytes,
      mime: row.mime,
      uploadedBy: row.uploadedBy,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async removeArchive(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const id = num(body.id);
    const row = await this.prisma.accountingArchive.findFirst({
      where: { id, accountSetId: set.id },
    });
    if (!row) throw new BusinessException(ErrorCode.NOT_FOUND, '档案不存在');
    await this.systemAsset.remove(row.fileKey);
    await this.prisma.accountingArchive.delete({ where: { id } });
    await this.audit(
      set.id,
      user,
      'ARCHIVE_REMOVE',
      'ARCHIVE',
      String(id),
      row.title,
    );
    return { id };
  }

  async invoiceSummary(
    user: CurrentUser,
    query: { accountSetId: number; period?: string },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const period = text(query.period) || currentPeriod();
    const [salesAll, entries] = await Promise.all([
      this.prisma.invoiceRequest.findMany({
        where: { enterpriseId: set.enterpriseId, status: 'ISSUED' },
        orderBy: { id: 'desc' },
        take: 500,
      }),
      this.prisma.accountingInvoiceEntry.findMany({
        where: { accountSetId: set.id, direction: 'IN' },
        orderBy: { id: 'desc' },
      }),
    ]);
    const sales = salesAll.filter((row) => {
      const date = row.issuedAt || row.createdAt;
      return (
        `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}` ===
        period
      );
    });
    let salesAmount = D(0);
    let salesTax = D(0);
    for (const row of sales) {
      salesAmount = salesAmount.plus(row.amount);
      salesTax = salesTax.plus(row.tax);
    }
    let purchaseAmount = D(0);
    let purchaseTax = D(0);
    for (const row of entries) {
      purchaseAmount = purchaseAmount.plus(row.amount);
      purchaseTax = purchaseTax.plus(row.tax);
    }
    const risks: { level: string; title: string; detail: string }[] = [];
    const seen = new Map<string, number>();
    for (const row of entries) {
      if (!row.invoiceNo) continue;
      seen.set(row.invoiceNo, (seen.get(row.invoiceNo) ?? 0) + 1);
    }
    for (const [invoiceNo, count] of seen) {
      if (count > 1)
        risks.push({
          level: 'WARN',
          title: '重复发票号',
          detail: `${invoiceNo} 出现 ${count} 次`,
        });
    }
    for (const row of entries) {
      const total = row.amount.plus(row.tax);
      if (!total.equals(row.total))
        risks.push({
          level: 'WARN',
          title: '金额与税额不匹配',
          detail: `${row.invoiceNo || row.id}：价税合计应 ${money(total)}，台账为 ${money(row.total)}`,
        });
      if (row.taxNo && ![15, 18, 20].includes(row.taxNo.length))
        risks.push({
          level: 'INFO',
          title: '税号长度异常',
          detail: `${row.invoiceNo || row.id}：${row.taxNo}`,
        });
    }
    return {
      accountSetId: set.id,
      period,
      sales: {
        count: sales.length,
        amount: money(salesAmount),
        tax: money(salesTax),
        total: money(salesAmount.plus(salesTax)),
      },
      purchase: {
        count: entries.length,
        amount: money(purchaseAmount),
        tax: money(purchaseTax),
        total: money(purchaseAmount.plus(purchaseTax)),
      },
      entries: entries.map((row) => ({
        id: row.id,
        accountSetId: row.accountSetId,
        direction: row.direction,
        invoiceNo: row.invoiceNo,
        invoiceType: row.invoiceType,
        invoiceDate: row.invoiceDate,
        counterparty: row.counterparty,
        taxNo: row.taxNo,
        amount: money(row.amount),
        tax: money(row.tax),
        total: money(row.total),
        status: row.status,
        voucherId: row.voucherId,
        note: row.note,
        createdAt: row.createdAt.toISOString(),
      })),
      salesRows: sales.map((row) => ({
        id: row.id,
        reqNo: row.reqNo,
        invoiceType: row.invoiceType,
        buyerName: row.buyerName,
        amount: money(row.amount),
        tax: money(row.tax),
        total: money(row.amount.plus(row.tax)),
        status: row.status,
        issuedAt: iso(row.issuedAt) || row.createdAt.toISOString(),
      })),
      risks,
    };
  }

  async saveInvoiceEntry(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const amount = D(body.amount);
    const tax = D(body.tax);
    const total = D(body.total ?? Number(amount.plus(tax)));
    const data = {
      accountSetId: set.id,
      direction:
        text(body.direction, 'IN').toUpperCase() === 'OUT' ? 'OUT' : 'IN',
      invoiceNo: text(body.invoiceNo).slice(0, 64),
      invoiceType: text(body.invoiceType).slice(0, 32),
      invoiceDate: text(body.invoiceDate),
      counterparty: text(body.counterparty).slice(0, 200),
      taxNo: text(body.taxNo).slice(0, 64),
      amount,
      tax,
      total,
      note: text(body.note).slice(0, 500),
    };
    const id = num(body.id);
    const row = id
      ? await this.prisma.accountingInvoiceEntry.update({ where: { id }, data })
      : await this.prisma.accountingInvoiceEntry.create({ data });
    await this.audit(
      set.id,
      user,
      id ? 'INVOICE_UPDATE' : 'INVOICE_CREATE',
      'INVOICE',
      String(row.id),
      `${data.direction} ${data.invoiceNo}`,
    );
    return {
      id: row.id,
      accountSetId: row.accountSetId,
      direction: row.direction,
      invoiceNo: row.invoiceNo,
      invoiceType: row.invoiceType,
      invoiceDate: row.invoiceDate,
      counterparty: row.counterparty,
      taxNo: row.taxNo,
      amount: money(row.amount),
      tax: money(row.tax),
      total: money(row.total),
      status: row.status,
      voucherId: row.voucherId,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async removeInvoiceEntry(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const id = num(body.id);
    const row = await this.prisma.accountingInvoiceEntry.findFirst({
      where: { id, accountSetId: set.id },
    });
    if (!row)
      throw new BusinessException(ErrorCode.NOT_FOUND, '发票台账记录不存在');
    await this.prisma.accountingInvoiceEntry.delete({ where: { id } });
    await this.audit(
      set.id,
      user,
      'INVOICE_REMOVE',
      'INVOICE',
      String(id),
      row.invoiceNo || String(id),
    );
    return { id };
  }

  async auditLogs(
    user: CurrentUser,
    query: { accountSetId: number; page: number; pageSize: number },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const { page, pageSize, offset } = pageParam(query.page, query.pageSize);
    const [rows, total] = await Promise.all([
      this.prisma.accountingAuditLog.findMany({
        where: { accountSetId: set.id },
        orderBy: { id: 'desc' },
        skip: offset,
        take: pageSize,
      }),
      this.prisma.accountingAuditLog.count({ where: { accountSetId: set.id } }),
    ]);
    return {
      list: rows.map((row) => ({
        id: row.id,
        accountSetId: row.accountSetId,
        userId: row.userId,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        detail: row.detail,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    };
  }

  private decorateBankLine(row: {
    id: number;
    accountSetId: number;
    bankAccount: string;
    date: string;
    summary: string;
    income: Prisma.Decimal;
    expense: Prisma.Decimal;
    balance: Prisma.Decimal;
    status: string;
    voucherId: number;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      accountSetId: row.accountSetId,
      bankAccount: row.bankAccount,
      date: row.date,
      summary: row.summary,
      income: money(row.income),
      expense: money(row.expense),
      balance: money(row.balance),
      status: row.status,
      voucherId: row.voucherId,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async bankLines(
    user: CurrentUser,
    query: { accountSetId: number; period?: string; bankAccount?: string },
  ) {
    const set = await this.loadSet(user, query.accountSetId);
    const rows = await this.prisma.accountingBankLine.findMany({
      where: {
        accountSetId: set.id,
        ...(query.bankAccount ? { bankAccount: query.bankAccount } : {}),
        ...(query.period ? { date: { startsWith: query.period } } : {}),
      },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      take: 2000,
    });
    return rows.map((row) => this.decorateBankLine(row));
  }

  async importBankLines(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const bankAccount = text(body.bankAccount).slice(0, 120);
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const data = rows.map((raw) => {
      const item = (raw || {}) as Row;
      const date = text(item.date).slice(0, 10);
      if (!date)
        throw new BusinessException(ErrorCode.BAD_REQUEST, '流水日期必填');
      return {
        accountSetId: set.id,
        bankAccount,
        date,
        summary: text(item.summary).slice(0, 200),
        income: D(item.income),
        expense: D(item.expense),
        balance: D(item.balance),
      };
    });
    if (data.length) {
      await this.prisma.accountingBankLine.createMany({ data });
      await this.audit(
        set.id,
        user,
        'BANK_IMPORT',
        'BANK',
        bankAccount || 'all',
        `导入银行流水 ${data.length} 行`,
      );
    }
    return { created: data.length };
  }

  async matchBankLine(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId), true);
    const id = num(body.id);
    const line = await this.prisma.accountingBankLine.findFirst({
      where: { id, accountSetId: set.id },
    });
    if (!line)
      throw new BusinessException(ErrorCode.NOT_FOUND, '银行流水不存在');
    let voucherId = num(body.voucherId);
    if (!voucherId) {
      const matches: Prisma.AccountingVoucherEntryWhereInput[] = [];
      if (line.income.gt(0)) matches.push({ debit: line.income });
      if (line.expense.gt(0)) matches.push({ credit: line.expense });
      if (!matches.length)
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '流水没有收入或支出金额，无法自动匹配',
        );
      const voucher = await this.prisma.accountingVoucher.findFirst({
        where: {
          accountSetId: set.id,
          status: 'POSTED',
          voucherDate: line.date,
          entries: {
            some: {
              subjectCode: { in: ['1001', '1002', '1012'] },
              OR: matches,
            },
          },
        },
        orderBy: { id: 'asc' },
      });
      if (!voucher)
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '未找到日期与金额匹配的已过账现金/银行凭证',
        );
      voucherId = voucher.id;
    }
    const voucher = await this.prisma.accountingVoucher.findFirst({
      where: { id: voucherId, accountSetId: set.id, status: 'POSTED' },
    });
    if (!voucher)
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '目标凭证不存在或未过账',
      );
    const updated = await this.prisma.accountingBankLine.update({
      where: { id },
      data: { status: 'MATCHED', voucherId },
    });
    await this.audit(
      set.id,
      user,
      'BANK_MATCH',
      'BANK',
      String(id),
      `匹配凭证 ${voucher.voucherWord}${voucher.voucherNo}`,
    );
    return this.decorateBankLine(updated);
  }

  /**
   * 建议型 AI 财务助手：规则式基线 + 统一模型通道补充；不自动过账、不写凭证。
   * 模型不可用或解析失败时回落到规则式建议。
   */
  async aiSuggest(user: CurrentUser, body: Row) {
    const set = await this.loadSet(user, num(body.accountSetId));
    const period = text(body.period) || currentPeriod();
    const rows = await this.trialBalanceRows(set.id, period);
    const map = new Map(rows.map((row) => [row.code, row]));
    const assets = this.sumCodes(map, [
      '1001',
      '1002',
      '1012',
      '1122',
      '1123',
      '1221',
      '1403',
      '1405',
      '1601',
      '1602',
      '1701',
      '1702',
      '1801',
    ]);
    const liabilities = this.sumCodes(map, [
      '2001',
      '2202',
      '2203',
      '2211',
      '2221',
      '2241',
    ]);
    const revenue = this.sumPeriodCodes(map, ['6001', '6051', '6111', '6301']);
    const expense = this.sumPeriodCodes(map, [
      '6401',
      '6402',
      '6403',
      '6601',
      '6602',
      '6603',
      '6711',
      '6801',
    ]);
    const cash = this.sumCodes(map, ['1001', '1002', '1012']);
    const [unposted, periodRow] = await Promise.all([
      this.prisma.accountingVoucher.count({
        where: { accountSetId: set.id, period, status: 'DRAFT' },
      }),
      this.prisma.accountingPeriod.findUnique({
        where: { accountSetId_period: { accountSetId: set.id, period } },
      }),
    ]);
    const suggestions: string[] = [];
    const add = (value: string) => {
      if (!suggestions.includes(value)) suggestions.push(value);
    };
    if (!set.initializedAt) add('先初始化会计科目与辅助核算，再录入期初余额。');
    if (!set.openingConfirmedAt)
      add('期初余额尚未确认：借贷平衡后确认锁定，避免后续报表口径漂移。');
    if (unposted > 0)
      add(`本期有 ${unposted} 张未过账凭证：过账后报表与期末结转才会纳入。`);
    if (cash.lt(0))
      add('现金及银行存款余额为负：检查银行流水、内部转账或凭证方向。');
    if (assets.lt(liabilities))
      add('资产总额小于负债总额：检查期初、凭证与科目方向。');
    if (periodRow?.status !== 'CLOSED' && unposted === 0)
      add('本期凭证已全部过账：可以结转损益并结账，锁定期间。');
    if (!suggestions.length)
      add('本期账务暂无明显异常：继续按业务单据及时录入凭证即可。');
    let mode = 'rule';
    let summary = `本期资产 ${money(assets)}，负债 ${money(liabilities)}，收入 ${money(revenue)}，利润 ${money(revenue.minus(expense))}。`;
    const channel = await resolveKbLlm(this.prisma, user.userId);
    const llm = await kbChatMulti(
      channel,
      [
        {
          role: 'system',
          content:
            '你是企业财务顾问。根据账套指标给出简明判断，只输出 JSON：{"summary":"","suggestions":[""]}。不要编造不存在的科目或金额，不给出自动过账指令。',
        },
        {
          role: 'user',
          content: JSON.stringify({
            period,
            assets: money(assets),
            liabilities: money(liabilities),
            revenue: money(revenue),
            expense: money(expense),
            cash: money(cash),
            unposted,
            initialized: Boolean(set.initializedAt),
            openingConfirmed: Boolean(set.openingConfirmedAt),
            periodStatus: periodRow?.status || 'OPEN',
            baseline: suggestions,
          }),
        },
      ],
      user.userId,
      700,
    );
    if (llm) {
      const parsed = parseJsonObject(llm.reply);
      if (parsed) {
        mode = 'llm';
        if (typeof parsed.summary === 'string' && parsed.summary.trim())
          summary = parsed.summary.trim().slice(0, 1000);
        const next = Array.isArray(parsed.suggestions)
          ? parsed.suggestions
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim())
              .filter(Boolean)
              .slice(0, 8)
          : [];
        if (next.length) suggestions.splice(0, suggestions.length, ...next);
        await this.aiEval
          .chargeByUsage(
            user.userId,
            'accounting_insight',
            {
              tokenIn: llm.promptTokens ?? 0,
              tokenOut: llm.completionTokens ?? 0,
              call: 1,
            },
            `accounting-ai:${set.id}`,
            { module: 'accounting', operation: 'suggest', model: llm.model },
          )
          .catch(() => undefined);
      }
    }
    return { mode, summary, suggestions, period };
  }
}

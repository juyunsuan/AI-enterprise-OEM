import { createHash } from 'crypto';
import { aiJson } from '../ai/ai-gateway';
import { LIST_ALL_LIMIT, text } from '../common/api';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';
import type { CurrentUser } from '../auth/current-user';
import { IdentityService } from '../identity/identity.service';
import { PrismaService } from '../prisma/prisma.service';
import { toJsonArray, toJsonObject } from '../shared/json-value';
import {
  importPrompt,
  isAssetImportKind,
  normalizeImportRows,
  ruleMapping,
  safeMapping,
} from './asset-import-parser';

type AnyRow = Record<string, unknown>;

function str(value: unknown, max = 500): string {
  return text(value).slice(0, max);
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function num(value: unknown, fallback = 0): number {
  return numOrNull(value) ?? fallback;
}

function dateOrNull(value: unknown): Date | null {
  const raw = str(value, 40);
  if (!raw) return null;
  const parsed = new Date(raw.length === 10 ? `${raw}T00:00:00.000Z` : raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function dateOf(value: unknown, field: string): Date {
  const parsed = dateOrNull(value);
  if (!parsed) {
    throw new BusinessException(ErrorCode.BAD_REQUEST, `${field} 不是有效日期`);
  }
  return parsed;
}

function limitOf(value: unknown, fallback = 2000): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), LIST_ALL_LIMIT);
}

function pageOf(value: unknown, fallback = 1): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function hashOf(...parts: string[]): string {
  return createHash('sha256')
    .update(parts.join('\n'))
    .digest('hex')
    .slice(0, 64);
}

function parseCsvRows(raw: string): Record<string, unknown>[] {
  const source = raw.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = firstLine.includes('\t')
    ? '\t'
    : firstLine.includes(';') && !firstLine.includes(',')
      ? ';'
      : ',';
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field);
      records.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field || row.length) {
    row.push(field);
    records.push(row);
  }
  const headers = (records.shift() ?? [])
    .map((item, index) => ({ header: item.trim(), index }))
    .filter((item) => item.header);
  return records
    .filter((record) => record.some((item) => item.trim()))
    .map((record) =>
      Object.fromEntries(
        headers.map(({ header, index }) => [
          header,
          record[index]?.trim() ?? '',
        ]),
      ),
    );
}

/**
 * 智慧分析 · 资产数据台（S0）。
 *
 * 只做导入、查询与归属隔离；指标 / 评分卡 / ABS / RWA 分析在后续 service 中读这些表。
 */
export class InsightAssetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: IdentityService,
  ) {}

  // ---------- 资产主数据 ----------

  async parseFile(user: CurrentUser, body: AnyRow) {
    const kind = str(body.kind, 30);
    const fileName = str(body.fileName, 300);
    const encoded = str(body.contentBase64, 20_000_000);
    if (!isAssetImportKind(kind)) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '不支持的数据类型');
    }
    if (!fileName || !encoded) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '文件内容不能为空');
    }
    if (/\.xls$/i.test(fileName)) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '旧版 XLS 请用 Excel 另存为 XLSX 或 CSV 后上传',
      );
    }
    let rows: Record<string, unknown>[] = [];
    let columns: string[] = [];
    const bytes = Buffer.from(encoded, 'base64');
    try {
      if (/\.xlsx$/i.test(fileName)) {
        const ExcelJS = await import('exceljs');
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(
          bytes as unknown as Parameters<typeof workbook.xlsx.load>[0],
        );
        const sheet = workbook.worksheets[0];
        if (!sheet)
          throw new BusinessException(
            ErrorCode.BAD_REQUEST,
            'XLSX 中没有工作表',
          );
        const values = (sheet.getSheetValues() as unknown[][]).filter(
          Array.isArray,
        );
        const headerIndex = values.findIndex((record) =>
          record.slice(1).some((value) => str(value).length > 0),
        );
        columns =
          headerIndex < 0
            ? []
            : (values[headerIndex] ?? [])
                .slice(1)
                .map(
                  (value, index) => str(value, 120) || `未命名列${index + 1}`,
                );
        rows = values
          .slice(headerIndex + 1)
          .filter((record) =>
            record.slice(1).some((value) => str(value).length > 0),
          )
          .map((record) =>
            Object.fromEntries(
              columns.map((header, index) => {
                const cell = record[index + 1] as
                  { text?: unknown; result?: unknown } | undefined;
                const value =
                  cell && typeof cell === 'object'
                    ? (cell.result ?? cell.text)
                    : cell;
                return [
                  header,
                  value instanceof Date ? value.toISOString() : value,
                ];
              }),
            ),
          );
      } else if (/\.json$/i.test(fileName)) {
        const parsed: unknown = JSON.parse(bytes.toString('utf8'));
        const list = Array.isArray(parsed) ? parsed : toJsonObject(parsed).rows;
        if (!Array.isArray(list))
          throw new BusinessException(
            ErrorCode.BAD_REQUEST,
            'JSON 应为行数组或包含 rows 数组的对象',
          );
        rows = list.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === 'object' && !Array.isArray(item),
        );
        columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
      } else if (/\.(csv|tsv|txt)$/i.test(fileName)) {
        rows = parseCsvRows(bytes.toString('utf8'));
        columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
      } else {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '请上传 XLSX、CSV、TSV 或 JSON 文件',
        );
      }
    } catch (error) {
      if (error instanceof BusinessException) throw error;
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '文件无法解析，请检查文件格式、编码和是否损坏',
      );
    }
    if (!rows.length)
      throw new BusinessException(ErrorCode.BAD_REQUEST, '文件中没有数据行');

    const rules = ruleMapping(kind, columns);
    let mapping = rules;
    let model = '';
    let aiUsed = false;
    if (body.ai !== false) {
      const prompt = importPrompt(
        kind,
        columns.slice(0, 80),
        rows
          .slice(0, 12)
          .map((row) =>
            Object.fromEntries(
              Object.entries(row).map(([key, value]) => [
                key,
                (typeof value === 'string' ||
                typeof value === 'number' ||
                typeof value === 'boolean'
                  ? String(value)
                  : (JSON.stringify(value) ?? '')
                ).slice(0, 300),
              ]),
            ),
          ),
      );
      const output = await aiJson(this.prisma, {
        userId: user.userId,
        module: 'insight',
        operation: 'asset.import.parse',
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
        maxTokens: 1800,
        timeoutMs: 90000,
        purpose: 'batch',
        validate: (data) => ({ mapping: safeMapping(kind, data.mapping) }),
      }).catch(() => null);
      const aiMapping = output?.data.mapping ?? {};
      if (Object.keys(aiMapping).length) {
        mapping = { ...rules };
        for (const [column, field] of Object.entries(aiMapping)) {
          if (Object.hasOwn(rules, column) && rules[column] !== field) continue;
          if (!columns.includes(column)) continue;
          mapping[column] = field;
        }
        model = output?.model ?? '';
        aiUsed = Object.entries(aiMapping).some(
          ([column, field]) => rules[column] !== field,
        );
      }
    }
    const normalized = normalizeImportRows(kind, columns, rows, mapping);
    await this.identity.audit(
      user.userId,
      '资产数据台',
      `解析文件 ${fileName}（${kind}，${aiUsed ? 'AI' : '规则'}，有效 ${normalized.summary.valid} 行）`,
    );
    return {
      kind,
      fileName,
      columns,
      mapping,
      parseMode: aiUsed ? ('mixed' as const) : ('rules' as const),
      model,
      ...normalized,
    };
  }

  async listInstruments(user: CurrentUser, query: AnyRow) {
    const keyword = str(query.keyword, 80);
    const rows = await this.prisma.insightMarketInstrument.findMany({
      where: {
        userId: user.userId,
        ...(keyword
          ? {
              OR: [
                { symbol: { contains: keyword } },
                { name: { contains: keyword } },
              ],
            }
          : {}),
        ...(str(query.market) ? { market: str(query.market, 16) } : {}),
        ...(str(query.assetClass)
          ? { assetClass: str(query.assetClass, 16) }
          : {}),
      },
      orderBy: [{ symbol: 'asc' }],
      take: LIST_ALL_LIMIT,
    });
    return rows.map((row) => this.shapeInstrument(row));
  }

  async saveInstrument(user: CurrentUser, body: AnyRow) {
    const symbol = str(body.symbol, 64);
    const name = str(body.name, 120);
    if (!symbol || !name) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        '资产代码与名称不能为空',
      );
    }
    const data = {
      name,
      market: str(body.market, 16) || 'CN',
      assetClass: str(body.assetClass, 16) || 'equity',
      currency: str(body.currency, 8) || 'CNY',
      industry: str(body.industry, 120),
      tags: toJsonArray(body.tags),
      status: str(body.status, 16) || 'active',
    };
    const row = await this.prisma.insightMarketInstrument.upsert({
      where: { userId_symbol: { userId: user.userId, symbol } },
      create: { userId: user.userId, symbol, ...data },
      update: data,
    });
    await this.identity.audit(user.userId, '资产数据台', `保存资产 ${symbol}`);
    return this.shapeInstrument(row);
  }

  async removeInstrument(user: CurrentUser, id: number) {
    const result = await this.prisma.insightMarketInstrument.deleteMany({
      where: { id, userId: user.userId },
    });
    if (result.count > 0) {
      await this.identity.audit(user.userId, '资产数据台', `删除资产 ${id}`);
    }
    return { id, deleted: result.count > 0 };
  }

  // ---------- 行情 ----------

  async importQuotes(user: CurrentUser, body: AnyRow) {
    const rows = Array.isArray(body.rows) ? (body.rows as AnyRow[]) : [];
    if (rows.length === 0) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '没有可导入的行情行');
    }
    const mode = str(body.mode, 8) === 'skip' ? 'skip' : 'upsert';
    const batch = await this.startImport(user.userId, 'quotes', rows.length);
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const errors: { row: number; message: string }[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i] || {};
      try {
        const symbol = str(row.symbol, 64);
        if (!symbol) throw new Error('symbol 不能为空');
        const tradeDate = dateOf(row.tradeDate, 'tradeDate');
        const close = numOrNull(row.close);
        if (close === null) throw new Error('close 不能为空');
        const data = {
          open: numOrNull(row.open),
          high: numOrNull(row.high),
          low: numOrNull(row.low),
          close,
          adjClose: numOrNull(row.adjClose),
          volume: numOrNull(row.volume),
          amount: numOrNull(row.amount),
          importId: batch.id,
        };
        const existing = await this.prisma.insightMarketQuote.findUnique({
          where: {
            userId_symbol_tradeDate: {
              userId: user.userId,
              symbol,
              tradeDate,
            },
          },
          select: { id: true },
        });
        if (existing) {
          if (mode === 'skip') {
            skipped += 1;
          } else {
            await this.prisma.insightMarketQuote.update({
              where: { id: existing.id },
              data,
            });
            updated += 1;
          }
        } else {
          await this.prisma.insightMarketQuote.create({
            data: { userId: user.userId, symbol, tradeDate, ...data },
          });
          inserted += 1;
        }
      } catch (error) {
        errors.push({ row: i + 1, message: (error as Error).message });
      }
    }
    await this.finishImport(batch.id, { inserted, updated, skipped, errors });
    return this.importResult(batch.id);
  }

  async listQuotes(user: CurrentUser, query: AnyRow) {
    const symbol = str(query.symbol, 64);
    const from = dateOrNull(query.from);
    const to = dateOrNull(query.to);
    const rows = await this.prisma.insightMarketQuote.findMany({
      where: {
        userId: user.userId,
        ...(symbol ? { symbol } : {}),
        ...(from || to
          ? {
              tradeDate: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ tradeDate: 'asc' }],
      take: limitOf(query.limit, 3000),
    });
    return rows.map((row) => ({
      id: row.id,
      symbol: row.symbol,
      tradeDate: row.tradeDate.toISOString().slice(0, 10),
      open: row.open === null ? null : Number(row.open),
      high: row.high === null ? null : Number(row.high),
      low: row.low === null ? null : Number(row.low),
      close: Number(row.close),
      adjClose: row.adjClose === null ? null : Number(row.adjClose),
      volume: row.volume === null ? null : Number(row.volume),
      amount: row.amount === null ? null : Number(row.amount),
    }));
  }

  // ---------- 多源估值 ----------

  async importValuations(user: CurrentUser, body: AnyRow) {
    const rows = Array.isArray(body.rows) ? (body.rows as AnyRow[]) : [];
    if (rows.length === 0) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '没有可导入的估值行');
    }
    const batch = await this.startImport(
      user.userId,
      'valuations',
      rows.length,
    );
    let inserted = 0;
    const errors: { row: number; message: string }[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i] || {};
      try {
        const symbol = str(row.symbol, 64);
        const source = str(row.source, 80);
        if (!symbol || !source) throw new Error('symbol / source 不能为空');
        const value = numOrNull(row.value);
        if (value === null) throw new Error('value 不能为空');
        await this.prisma.insightAssetValuation.create({
          data: {
            userId: user.userId,
            symbol,
            source,
            kind: str(row.kind, 40) || 'estimate',
            value,
            currency: str(row.currency, 8) || 'CNY',
            confidence: numOrNull(row.confidence),
            valuedAt: dateOrNull(row.valuedAt),
            writtenAt: dateOrNull(row.writtenAt),
            cycle:
              numOrNull(row.cycle) === null ? null : Math.floor(num(row.cycle)),
            raw: toJsonObject(row),
            importId: batch.id,
          },
        });
        inserted += 1;
      } catch (error) {
        errors.push({ row: i + 1, message: (error as Error).message });
      }
    }
    await this.finishImport(batch.id, { inserted, errors });
    return this.importResult(batch.id);
  }

  async listValuations(user: CurrentUser, query: AnyRow) {
    const symbol = str(query.symbol, 64);
    const rows = await this.prisma.insightAssetValuation.findMany({
      where: { userId: user.userId, ...(symbol ? { symbol } : {}) },
      orderBy: [{ valuedAt: 'desc' }, { id: 'desc' }],
      take: limitOf(query.limit, 500),
    });
    return rows.map((row) => ({
      id: row.id,
      symbol: row.symbol,
      source: row.source,
      kind: row.kind,
      value: Number(row.value),
      currency: row.currency,
      confidence: row.confidence === null ? null : Number(row.confidence),
      valuedAt: row.valuedAt ? row.valuedAt.toISOString() : null,
      writtenAt: row.writtenAt ? row.writtenAt.toISOString() : null,
      cycle: row.cycle,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  // ---------- 新闻 / 公告 ----------

  async importNews(user: CurrentUser, body: AnyRow) {
    const rows = Array.isArray(body.rows) ? (body.rows as AnyRow[]) : [];
    if (rows.length === 0) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '没有可导入的新闻行');
    }
    const batch = await this.startImport(user.userId, 'news', rows.length);
    let inserted = 0;
    let skipped = 0;
    const errors: { row: number; message: string }[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i] || {};
      try {
        const title = str(row.title, 300);
        if (!title) throw new Error('title 不能为空');
        const publishedAt = dateOf(row.publishedAt, 'publishedAt');
        const sourceUrl = str(row.sourceUrl, 1000);
        const content = str(row.content, 20000);
        const contentHash =
          str(row.contentHash, 128) ||
          hashOf(title, publishedAt.toISOString(), sourceUrl, content);
        const existing = await this.prisma.insightMarketNews.findUnique({
          where: { userId_contentHash: { userId: user.userId, contentHash } },
          select: { id: true },
        });
        if (existing) {
          skipped += 1;
        } else {
          await this.prisma.insightMarketNews.create({
            data: {
              userId: user.userId,
              symbol: str(row.symbol, 64),
              title,
              sourceUrl,
              publishedAt,
              content,
              contentHash,
              importId: batch.id,
            },
          });
          inserted += 1;
        }
      } catch (error) {
        errors.push({ row: i + 1, message: (error as Error).message });
      }
    }
    await this.finishImport(batch.id, { inserted, skipped, errors });
    return this.importResult(batch.id);
  }

  async listNews(user: CurrentUser, query: AnyRow) {
    const symbol = str(query.symbol, 64);
    const from = dateOrNull(query.from);
    const to = dateOrNull(query.to);
    const rows = await this.prisma.insightMarketNews.findMany({
      where: {
        userId: user.userId,
        ...(symbol ? { symbol } : {}),
        ...(from || to
          ? {
              publishedAt: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: limitOf(query.limit, 500),
    });
    return rows.map((row) => ({
      id: row.id,
      symbol: row.symbol,
      title: row.title,
      sourceUrl: row.sourceUrl,
      publishedAt: row.publishedAt.toISOString(),
      content: row.content,
      sentiment: row.sentiment,
      sentimentScore:
        row.sentimentScore === null ? null : Number(row.sentimentScore),
      createdAt: row.createdAt.toISOString(),
    }));
  }

  // ---------- 持仓快照 ----------

  async listPortfolios(user: CurrentUser) {
    const rows = await this.prisma.insightMarketPortfolio.findMany({
      where: { userId: user.userId },
      orderBy: [{ updatedAt: 'desc' }],
      take: LIST_ALL_LIMIT,
    });
    return rows.map((row) => this.shapePortfolio(row));
  }

  async savePortfolio(user: CurrentUser, body: AnyRow) {
    const name = str(body.name, 120);
    if (!name) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '组合名称不能为空');
    }
    const asOfDate = dateOf(body.asOfDate, 'asOfDate');
    const data = {
      name,
      baseCurrency: str(body.baseCurrency, 8) || 'CNY',
      benchmarkSymbol: str(body.benchmarkSymbol, 64),
      asOfDate,
      holdings: toJsonArray(body.holdings),
      note: str(body.note, 1000),
    };
    const id = numOrNull(body.id);
    const row =
      id && id > 0
        ? await this.prisma.insightMarketPortfolio
            .updateMany({
              where: { id, userId: user.userId },
              data,
            })
            .then(async (result) => {
              if (result.count === 0) {
                throw new BusinessException(ErrorCode.NOT_FOUND, '组合不存在');
              }
              return this.prisma.insightMarketPortfolio.findUniqueOrThrow({
                where: { id },
              });
            })
        : await this.prisma.insightMarketPortfolio.create({
            data: { userId: user.userId, ...data },
          });
    await this.identity.audit(user.userId, '资产数据台', `保存组合 ${name}`);
    return this.shapePortfolio(row);
  }

  async removePortfolio(user: CurrentUser, id: number) {
    const result = await this.prisma.insightMarketPortfolio.deleteMany({
      where: { id, userId: user.userId },
    });
    return { id, deleted: result.count > 0 };
  }

  // ---------- 导入批次 ----------

  async listImports(user: CurrentUser, query: AnyRow) {
    const rows = await this.prisma.insightAssetImport.findMany({
      where: {
        userId: user.userId,
        ...(str(query.kind) ? { kind: str(query.kind, 40) } : {}),
      },
      orderBy: [{ createdAt: 'desc' }],
      take: limitOf(query.limit, 50),
    });
    return rows.map((row) => this.shapeImport(row));
  }

  // ---------- 信贷台账 ----------

  async listSnapshots(user: CurrentUser) {
    const rows = await this.prisma.insightCreditSnapshot.findMany({
      where: { userId: user.userId },
      orderBy: [{ asOfDate: 'desc' }, { id: 'desc' }],
      take: LIST_ALL_LIMIT,
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      asOfDate: row.asOfDate.toISOString().slice(0, 10),
      sourceFileName: row.sourceFileName,
      rowCount: row.rowCount,
      status: row.status,
      error: row.error,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async importLoans(user: CurrentUser, body: AnyRow) {
    const rows = Array.isArray(body.rows) ? (body.rows as AnyRow[]) : [];
    if (rows.length === 0) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '没有可导入的贷款行');
    }
    const name = str(body.name, 120);
    if (!name) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '快照名称不能为空');
    }
    const asOfDate = dateOf(body.asOfDate, 'asOfDate');
    const snapshot = await this.prisma.insightCreditSnapshot.create({
      data: {
        userId: user.userId,
        name,
        asOfDate,
        sourceFileName: str(body.sourceFileName, 300),
        status: 'running',
      },
    });
    const batch = await this.startImport(
      user.userId,
      'credit-loans',
      rows.length,
    );
    let inserted = 0;
    let updated = 0;
    const errors: { row: number; message: string }[] = [];
    try {
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i] || {};
        try {
          const loanId = str(row.loanId, 120);
          if (!loanId) throw new Error('loanId 不能为空');
          const balance = numOrNull(row.balance);
          if (balance === null) throw new Error('balance 不能为空');
          const data = {
            counterparty: str(row.counterparty, 200),
            industry: str(row.industry, 120),
            region: str(row.region, 120),
            product: str(row.product, 120),
            currency: str(row.currency, 8) || 'CNY',
            balance,
            originalAmount: numOrNull(row.originalAmount),
            interestRate: numOrNull(row.interestRate),
            startDate: dateOrNull(row.startDate),
            maturityDate: dateOrNull(row.maturityDate),
            dpd: Math.max(0, Math.floor(num(row.dpd))),
            stage: str(row.stage, 20),
            classification: str(row.classification, 40),
            collateralValue: numOrNull(row.collateralValue),
            collateralType: str(row.collateralType, 80),
            ltv: numOrNull(row.ltv),
            forbearance: Boolean(row.forbearance),
            restructured: Boolean(row.restructured),
            status: str(row.status, 40),
            raw: toJsonObject(row),
            importId: batch.id,
          };
          const existing = await this.prisma.insightCreditLoan.findUnique({
            where: {
              snapshotId_loanId: { snapshotId: snapshot.id, loanId },
            },
            select: { id: true },
          });
          if (existing) {
            await this.prisma.insightCreditLoan.update({
              where: { id: existing.id },
              data,
            });
            updated += 1;
          } else {
            await this.prisma.insightCreditLoan.create({
              data: {
                userId: user.userId,
                snapshotId: snapshot.id,
                loanId,
                ...data,
              },
            });
            inserted += 1;
          }
        } catch (error) {
          errors.push({ row: i + 1, message: (error as Error).message });
        }
      }
      await this.prisma.insightCreditSnapshot.update({
        where: { id: snapshot.id },
        data: {
          rowCount: inserted + updated,
          status: errors.length > 0 ? 'partial' : 'success',
          error: errors.length > 0 ? `${errors.length} 行导入失败` : '',
        },
      });
      await this.finishImport(batch.id, { inserted, updated, errors });
      return this.importResult(batch.id);
    } catch (error) {
      await this.prisma.insightCreditSnapshot
        .update({
          where: { id: snapshot.id },
          data: {
            status: 'failed',
            error: (error as Error).message.slice(0, 500),
          },
        })
        .catch(() => undefined);
      await this.finishImport(batch.id, {
        inserted,
        updated,
        errors,
        status: 'failed',
      }).catch(() => undefined);
      throw error;
    }
  }

  async listLoans(user: CurrentUser, query: AnyRow) {
    const snapshotId = numOrNull(query.snapshotId);
    const industry = str(query.industry, 120);
    const pageSize = Math.min(pageOf(query.pageSize, 200), 1000);
    const page = pageOf(query.page, 1);
    const rows = await this.prisma.insightCreditLoan.findMany({
      where: {
        userId: user.userId,
        ...(snapshotId ? { snapshotId: Math.floor(snapshotId) } : {}),
        ...(industry ? { industry } : {}),
      },
      orderBy: [{ id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return rows.map((row) => ({
      id: row.id,
      snapshotId: row.snapshotId,
      loanId: row.loanId,
      counterparty: row.counterparty,
      industry: row.industry,
      region: row.region,
      product: row.product,
      currency: row.currency,
      balance: Number(row.balance),
      originalAmount:
        row.originalAmount === null ? null : Number(row.originalAmount),
      interestRate: row.interestRate === null ? null : Number(row.interestRate),
      startDate: row.startDate
        ? row.startDate.toISOString().slice(0, 10)
        : null,
      maturityDate: row.maturityDate
        ? row.maturityDate.toISOString().slice(0, 10)
        : null,
      dpd: row.dpd,
      stage: row.stage,
      classification: row.classification,
      collateralValue:
        row.collateralValue === null ? null : Number(row.collateralValue),
      collateralType: row.collateralType,
      ltv: row.ltv === null ? null : Number(row.ltv),
      forbearance: row.forbearance,
      restructured: row.restructured,
      status: row.status,
    }));
  }

  async removeSnapshot(user: CurrentUser, id: number) {
    const snapshot = await this.prisma.insightCreditSnapshot.findFirst({
      where: { id, userId: user.userId },
      select: { id: true },
    });
    if (!snapshot) {
      return { id, deleted: false };
    }
    await this.prisma.$transaction([
      this.prisma.insightCreditLoan.deleteMany({
        where: { snapshotId: id, userId: user.userId },
      }),
      this.prisma.insightCreditSnapshot.delete({ where: { id } }),
    ]);
    await this.identity.audit(user.userId, '资产数据台', `删除信贷快照 ${id}`);
    return { id, deleted: true };
  }

  // ---------- 内部 ----------

  private async startImport(userId: string, kind: string, rows: number) {
    return this.prisma.insightAssetImport.create({
      data: { userId, kind, rows, status: 'running' },
    });
  }

  private async finishImport(
    id: number,
    input: {
      inserted?: number;
      updated?: number;
      skipped?: number;
      errors?: { row: number; message: string }[];
      status?: string;
    },
  ) {
    const errors = input.errors ?? [];
    return this.prisma.insightAssetImport.update({
      where: { id },
      data: {
        inserted: input.inserted ?? 0,
        updated: input.updated ?? 0,
        skipped: input.skipped ?? 0,
        errors: toJsonArray(errors),
        status: input.status ?? (errors.length > 0 ? 'partial' : 'success'),
      },
    });
  }

  private async importResult(id: number) {
    const row = await this.prisma.insightAssetImport.findUniqueOrThrow({
      where: { id },
    });
    return { batch: this.shapeImport(row) };
  }

  private shapeImport(row: {
    id: number;
    kind: string;
    fileName: string;
    rows: number;
    inserted: number;
    updated: number;
    skipped: number;
    status: string;
    errors: unknown;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      kind: row.kind,
      fileName: row.fileName,
      rows: row.rows,
      inserted: row.inserted,
      updated: row.updated,
      skipped: row.skipped,
      status: row.status,
      errors: this.errorsOf(row.errors),
      createdAt: row.createdAt.toISOString(),
    };
  }

  private errorsOf(value: unknown): { row: number; message: string }[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry) => {
      const item = entry as { row?: unknown; message?: unknown };
      const row = Number(item?.row);
      const message = text(item?.message);
      return Number.isFinite(row) && message ? [{ row, message }] : [];
    });
  }

  private shapeInstrument(row: {
    id: number;
    symbol: string;
    name: string;
    market: string;
    assetClass: string;
    currency: string;
    industry: string;
    tags: unknown;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      symbol: row.symbol,
      name: row.name,
      market: row.market,
      assetClass: row.assetClass,
      currency: row.currency,
      industry: row.industry,
      tags: Array.isArray(row.tags)
        ? row.tags.flatMap((tag) => (typeof tag === 'string' ? [tag] : []))
        : [],
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private shapePortfolio(row: {
    id: number;
    name: string;
    baseCurrency: string;
    benchmarkSymbol: string;
    asOfDate: Date;
    holdings: unknown;
    note: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      name: row.name,
      baseCurrency: row.baseCurrency,
      benchmarkSymbol: row.benchmarkSymbol,
      asOfDate: row.asOfDate.toISOString().slice(0, 10),
      holdings: Array.isArray(row.holdings) ? row.holdings : [],
      note: row.note,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

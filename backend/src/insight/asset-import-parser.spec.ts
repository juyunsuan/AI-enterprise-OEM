import {
  normalizeImportRows,
  ruleMapping,
  safeMapping,
} from './asset-import-parser';

describe('asset import parser', () => {
  it('maps Chinese quote headers and normalizes numbers and dates', () => {
    const columns = ['证券代码', '交易日期', '收盘价', '成交量'];
    const mapping = ruleMapping('quotes', columns);
    const result = normalizeImportRows(
      'quotes',
      columns,
      [
        {
          证券代码: '600519',
          交易日期: '2026/11/26',
          收盘价: '1,500.20',
          成交量: '12000',
        },
      ],
      mapping,
    );
    expect(result.rows).toEqual([
      {
        symbol: '600519',
        tradeDate: '2026-11-26',
        close: 1500.2,
        volume: 12000,
      },
    ]);
    expect(result.summary).toEqual({ total: 1, valid: 1, invalid: 0 });
  });

  it('drops invalid rows with actionable issues instead of guessing values', () => {
    const columns = ['代码', '日期', '收盘'];
    const result = normalizeImportRows(
      'quotes',
      columns,
      [
        { 代码: '600519', 日期: '2026-11-26', 收盘: 'not-a-number' },
        { 代码: '000001', 日期: '2026-11-26', 收盘: 10 },
        { 代码: '', 日期: '2026-11-26', 收盘: 11 },
      ],
      ruleMapping('quotes', columns),
    );
    expect(result.rows).toHaveLength(1);
    expect(result.summary).toEqual({ total: 3, valid: 1, invalid: 2 });
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 2, field: 'close', severity: 'error' }),
        expect.objectContaining({ row: 4, field: 'symbol', severity: 'error' }),
      ]),
    );
  });

  it('rejects impossible calendar dates', () => {
    const result = normalizeImportRows(
      'quotes',
      ['symbol', 'tradeDate', 'close'],
      [{ symbol: 'S1', tradeDate: '2026-02-30', close: 10 }],
      ruleMapping('quotes', ['symbol', 'tradeDate', 'close']),
    );
    expect(result.rows).toEqual([]);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ field: 'tradeDate', severity: 'error' }),
    );
  });

  it('accepts only standard fields from AI mappings', () => {
    expect(
      safeMapping('valuations', {
        估值来源: 'source',
        价值: 'value',
        恶意字段: 'userId',
      }),
    ).toEqual({ 估值来源: 'source', 价值: 'value' });
  });

  it('normalizes credit booleans and creates deterministic news hashes', () => {
    const credit = normalizeImportRows(
      'credit-loans',
      ['借据编号', '余额', '展期'],
      [{ 借据编号: 'L1', 余额: 100, 展期: '是' }],
      ruleMapping('credit-loans', ['借据编号', '余额', '展期']),
    );
    expect(credit.rows[0]).toMatchObject({
      loanId: 'L1',
      balance: 100,
      forbearance: true,
    });
    const news = normalizeImportRows(
      'news',
      ['标题', '发布时间'],
      [
        { 标题: '公告', 发布时间: '2026-11-26' },
        { 标题: '公告', 发布时间: '2026-11-26' },
      ],
      ruleMapping('news', ['标题', '发布时间']),
    );
    expect(news.rows[0]?.contentHash).toBe(news.rows[1]?.contentHash);
    expect(news.rows[0]?.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('caps news preview processing at the 1000-row import limit', () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      title: `公告 ${index}`,
      publishedAt: '2026-11-26',
    }));
    const result = normalizeImportRows(
      'news',
      ['title', 'publishedAt'],
      rows,
      ruleMapping('news', ['title', 'publishedAt']),
    );
    expect(result.summary).toEqual({ total: 1001, valid: 1000, invalid: 0 });
    expect(result.issues).toContainEqual(
      expect.objectContaining({ row: 1001, severity: 'warning' }),
    );
  });

  it('caps preview processing at 5000 rows', () => {
    const rows = Array.from({ length: 5001 }, (_, index) => ({
      symbol: `S${index}`,
      tradeDate: '2026-11-26',
      close: index + 1,
    }));
    const result = normalizeImportRows(
      'quotes',
      ['symbol', 'tradeDate', 'close'],
      rows,
      ruleMapping('quotes', ['symbol', 'tradeDate', 'close']),
    );
    expect(result.summary).toEqual({ total: 5001, valid: 5000, invalid: 0 });
    expect(result.issues).toContainEqual(
      expect.objectContaining({ row: 5001, severity: 'warning' }),
    );
  });
});

import { CurrentUser } from '../auth/current-user';
import { aiJson } from '../ai/ai-gateway';
import { InsightAssetService } from './asset.service';

jest.mock('../ai/ai-gateway', () => ({ aiJson: jest.fn() }));

const aiJsonMock = jest.mocked(aiJson);
const user = new CurrentUser('user-1', 'tester', 'admin');

function service() {
  const audit = jest.fn().mockResolvedValue(undefined);
  const instance = new InsightAssetService(
    {} as ConstructorParameters<typeof InsightAssetService>[0],
    { audit } as unknown as ConstructorParameters<
      typeof InsightAssetService
    >[1],
  );
  return { instance, audit };
}

function body(fileName: string, content: string, ai = false) {
  return {
    kind: 'quotes',
    fileName,
    contentBase64: Buffer.from(content).toString('base64'),
    ai,
  };
}

describe('InsightAssetService.parseFile', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    aiJsonMock.mockResolvedValue(null);
  });

  it('parses Chinese CSV headers without AI and excludes invalid rows', async () => {
    const { instance, audit } = service();
    const result = await instance.parseFile(
      user,
      body(
        'quotes.csv',
        '证券代码,交易日期,收盘价\n600519,2026-11-26,1500\n000001,2026-11-26,坏数据',
      ),
    );
    expect(result.parseMode).toBe('rules');
    expect(result.rows).toEqual([
      { symbol: '600519', tradeDate: '2026-11-26', close: 1500 },
    ]);
    expect(result.summary).toEqual({ total: 2, valid: 1, invalid: 1 });
    expect(aiJsonMock).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(
      'user-1',
      '资产数据台',
      expect.stringContaining('有效 1 行'),
    );
  });

  it('parses an XLSX workbook through the same normalized preview', async () => {
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('行情');
    sheet.addRow(['证券代码', '交易日期', '收盘价']);
    sheet.addRow(['600519', '2026-11-26', 1500]);
    const bytes = await workbook.xlsx.writeBuffer();
    const { instance } = service();
    const result = await instance.parseFile(user, {
      kind: 'quotes',
      fileName: 'quotes.xlsx',
      contentBase64: Buffer.from(bytes).toString('base64'),
      ai: false,
    });
    expect(result.rows).toEqual([
      { symbol: '600519', tradeDate: '2026-11-26', close: 1500 },
    ]);
  });

  it('keeps CSV column alignment when an unnamed column is present', async () => {
    const { instance } = service();
    const result = await instance.parseFile(
      user,
      body('quotes.csv', '代码,,交易日期,收盘价\n600519,忽略,2026-11-26,1500'),
    );
    expect(result.rows[0]).toMatchObject({ symbol: '600519', close: 1500 });
  });

  it('uses metered AI mapping without a charge code and validates its output', async () => {
    aiJsonMock.mockImplementation(async (_prisma, input) => {
      expect(input.module).toBe('insight');
      expect(input.operation).toBe('asset.import.parse');
      expect(input).not.toHaveProperty('charge');
      const validated = input.validate?.({ mapping: { 成交日: 'tradeDate' } });
      expect(validated).toEqual({ mapping: { 成交日: 'tradeDate' } });
      expect(input.validate?.({ mapping: { 成交日: 'userId' } })).toEqual({
        mapping: {},
      });
      return {
        data: { mapping: { 成交日: 'tradeDate' } },
        reply: '{}',
        model: 'test-model',
        source: 'account',
        elapsedMs: 1,
        usage: { tokenIn: 1, tokenOut: 1, call: 1 },
      };
    });
    const { instance } = service();
    const result = await instance.parseFile(
      user,
      body('quotes.csv', '代码,成交日,价格\n600519,2026-11-26,1500', true),
    );
    expect(result.parseMode).toBe('mixed');
    expect(result.model).toBe('test-model');
    expect(result.rows[0]).toEqual({
      symbol: '600519',
      tradeDate: '2026-11-26',
      close: 1500,
    });
  });

  it('falls back to rules when AI is unavailable', async () => {
    const { instance } = service();
    const result = await instance.parseFile(
      user,
      body('quotes.csv', '代码,日期,收盘价\n600519,2026-11-26,1500', true),
    );
    expect(result.parseMode).toBe('rules');
    expect(result.model).toBe('');
    expect(result.summary.valid).toBe(1);
  });

  it('falls back to rules when the AI gateway throws', async () => {
    aiJsonMock.mockRejectedValue(new Error('gateway unavailable'));
    const { instance } = service();
    const result = await instance.parseFile(
      user,
      body('quotes.csv', '代码,日期,收盘价\n600519,2026-11-26,1500', true),
    );
    expect(result.parseMode).toBe('rules');
    expect(result.summary.valid).toBe(1);
  });

  it('rejects legacy XLS with a conversion hint', async () => {
    const { instance } = service();
    await expect(
      instance.parseFile(user, body('quotes.xls', 'x')),
    ).rejects.toThrow('另存为 XLSX 或 CSV');
  });
});

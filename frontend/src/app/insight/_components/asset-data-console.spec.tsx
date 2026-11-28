import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AssetDataConsole from './asset-data-console';

const mocks = vi.hoisted(() => ({
  parseFile: vi.fn(),
  imports: vi.fn(),
  instruments: vi.fn(),
  importQuotes: vi.fn(),
  importValuations: vi.fn(),
  importNews: vi.fn(),
  importLoans: vi.fn(),
}));

vi.mock('@/api/insight-asset', () => ({
  insightAssetApi: mocks,
}));

const parsedFile = {
  kind: 'quotes',
  fileName: 'quotes.xlsx',
  columns: ['证券代码', '交易日期', '收盘价'],
  rows: [{ symbol: 'CN:600519', tradeDate: '2026-11-26', close: 1500 }],
  parseMode: 'mixed',
  model: 'test-model',
  mapping: {
    证券代码: 'symbol',
    交易日期: 'tradeDate',
    收盘价: 'close',
  },
  issues: [],
  summary: { total: 1, valid: 1, invalid: 0 },
};

function renderConsole() {
  const { container } = render(
    <App>
      <AssetDataConsole kinds={['quotes']} showInstruments={false} />
    </App>,
  );
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('找不到文件上传控件');
  return input;
}

async function upload(input: HTMLInputElement, fileName = 'quotes.xlsx') {
  fireEvent.change(input, {
    target: {
      files: [new File(['证券代码,交易日期,收盘价'], fileName)],
    },
  });
}

describe('AssetDataConsole 文件导入', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.imports.mockResolvedValue([]);
    mocks.instruments.mockResolvedValue([]);
    mocks.parseFile.mockResolvedValue(parsedFile);
    mocks.importQuotes.mockResolvedValue({
      batch: { id: 1, inserted: 1, updated: 0, skipped: 0 },
    });
  });

  it('展示标准化字段预览并仅提交有效行', async () => {
    const input = renderConsole();
    await upload(input);

    expect(await screen.findByText('AI + 规则')).toBeTruthy();
    expect(screen.getByText(/模型：test-model/)).toBeTruthy();
    expect(screen.getAllByText('symbol').length).toBeGreaterThan(0);
    expect(screen.getByText('CN:600519')).toBeTruthy();
    expect(screen.getByText('1500')).toBeTruthy();
    expect(mocks.parseFile).toHaveBeenCalledWith({
      body: expect.objectContaining({
        kind: 'quotes',
        fileName: 'quotes.xlsx',
        contentBase64: expect.any(String),
      }),
    });

    fireEvent.click(screen.getByRole('button', { name: /确认导入 1 行/ }));

    await waitFor(() =>
      expect(mocks.importQuotes).toHaveBeenCalledWith({
        body: { rows: parsedFile.rows },
      }),
    );
    expect(screen.getByRole('link', { name: '去分析' }).getAttribute('href')).toBe(
      '/insight/asset-research',
    );
  });

  it('解析阶段排除错误行，确认导入不包含无效数据', async () => {
    mocks.parseFile.mockResolvedValue({
      ...parsedFile,
      issues: [
        { row: 3, field: 'close', severity: 'error', message: '收盘价无效' },
      ],
      summary: { total: 2, valid: 1, invalid: 1 },
    });
    const input = renderConsole();
    await upload(input, 'quotes.csv');

    expect(await screen.findByText('发现 1 行错误，默认仅导入有效行')).toBeTruthy();
    expect(screen.getByText('收盘价无效')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /确认导入 1 行/ }));

    await waitFor(() =>
      expect(mocks.importQuotes).toHaveBeenCalledWith({
        body: { rows: parsedFile.rows },
      }),
    );
  });

  it('旧版 XLS 在请求服务前给出转换提示', async () => {
    const input = renderConsole();
    await upload(input, 'quotes.xls');

    expect(
      await screen.findByText('旧版 XLS 请用 Excel 另存为 XLSX 或 CSV 后上传'),
    ).toBeTruthy();
    expect(mocks.parseFile).not.toHaveBeenCalled();
  });
});

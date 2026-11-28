import {
  deflatedSharpeRatio,
  purgedWalkForwardSplits,
  runBacktest,
} from './backtest-engine';

describe('backtest-engine', () => {
  it('applies a close-of-day signal on the next day without future data', () => {
    const result = runBacktest({
      symbols: ['A', 'B'],
      prices: { A: [100, 100, 200], B: [100, 200, 100] },
      weightsByDate: { '0': { A: 1, B: 0 } },
      benchmark: [100, 100, 200],
    });
    expect(result.equity).toEqual([1, 1, 2]);
    expect(result.weightsByDate['1']).toEqual({ A: 1, B: 0 });
    expect(result.trades[0]).toMatchObject({
      date: '1',
      symbol: 'A',
      side: 'buy',
    });
    expect(result.benchmarkEquity).toEqual([1, 1, 2]);
  });

  it('reduces final equity when transaction costs are enabled', () => {
    const input = {
      symbols: ['A', 'B'],
      prices: { A: [100, 110, 105, 120], B: [100, 90, 105, 110] },
      rebalanceEvery: 1,
      costBps: 0,
    };
    const free = runBacktest(input);
    const costly = runBacktest({ ...input, costBps: 30 });
    expect(costly.equity[costly.equity.length - 1]).toBeLessThan(
      free.equity[free.equity.length - 1],
    );
    expect(costly.metrics.totalCosts).toBeGreaterThan(0);
    expect(costly.metrics.turnover).toBeGreaterThan(0);
  });

  it('computes monthly groups, benchmark returns and triple barrier labels', () => {
    const result = runBacktest({
      symbols: ['A'],
      prices: { A: [100, 110, 99, 108, 105, 120] },
      dates: [
        '2026-01-01',
        '2026-01-02',
        '2026-01-03',
        '2026-02-01',
        '2026-02-02',
        '2026-02-03',
      ],
      benchmark: [100, 101, 102, 103, 104, 105],
      tripleBarrier: { takeProfit: 0.05, stopLoss: 0.1, maxHold: 2 },
    });
    expect(result.dates).toHaveLength(6);
    expect(result.monthlyReturns.map((month) => month.month)).toEqual([
      '2026-01',
      '2026-02',
    ]);
    expect(result.tripleBarrierLabels.A[0]).toBe(1);
    expect(result.metrics.benchmarkReturn).toBeCloseTo(0.05, 12);
    expect(result.metrics.maxDrawdown).not.toBeNull();
  });

  it('returns finite deflated Sharpe values and purged splits without overlap', () => {
    const dsr = deflatedSharpeRatio(1.2, 20, 500, 0.1, 3.2);
    expect(Number.isFinite(dsr)).toBe(true);
    expect(dsr).toBeGreaterThanOrEqual(0);
    expect(dsr).toBeLessThanOrEqual(1);
    expect(Number.isFinite(deflatedSharpeRatio(0.5, 1, 100, 0, 3))).toBe(true);
    const splits = purgedWalkForwardSplits(20, 4, 3, 1, 1);
    expect(splits.length).toBeGreaterThan(0);
    expect(splits[0]).toEqual({
      trainStart: 0,
      trainEnd: 4,
      testStart: 6,
      testEnd: 9,
    });
    splits.forEach((split) => {
      expect(split.trainEnd).toBeLessThanOrEqual(split.testStart);
      expect(split.testEnd).toBeLessThanOrEqual(20);
    });
  });
});

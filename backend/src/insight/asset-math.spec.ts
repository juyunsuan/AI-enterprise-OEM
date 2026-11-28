import {
  concentration,
  correlationMatrix,
  performanceMetrics,
  priceSeriesMetrics,
  returnsFromPrices,
  riskContributions,
  technicalIndicators,
  weightedQuantile,
} from './asset-math';

describe('asset-math', () => {
  it('computes simple returns, maximum drawdown and Sharpe from fixed samples', () => {
    const prices = [100, 120, 90, 110];
    const returns = returnsFromPrices(prices);
    expect(returns[0]).toBeCloseTo(0.2, 12);
    expect(returns[1]).toBeCloseTo(-0.25, 12);
    expect(returns[2]).toBeCloseTo(110 / 90 - 1, 12);
    const drawdown = priceSeriesMetrics(prices);
    expect(drawdown.maxDrawdown).toBeCloseTo(-0.25, 12);
    expect(drawdown.maxDrawdownStart).toBe(1);
    expect(drawdown.maxDrawdownEnd).toBe(2);
    const sample = performanceMetrics(returns, 3);
    const average =
      returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const deviation = Math.sqrt(
      returns.reduce((sum, value) => sum + (value - average) ** 2, 0) / 2,
    );
    expect(sample.sharpe).toBeCloseTo(
      (average * 3) / (deviation * Math.sqrt(3)),
      12,
    );
    expect(sample.annualReturn).toBeCloseTo(110 / 100 - 1, 12);
    expect(sample.var95).toBeNull();
  });

  it('returns null for invalid or insufficient samples', () => {
    expect(returnsFromPrices([100, 0, 110, NaN, 120])).toEqual([]);
    expect(performanceMetrics([]).annualReturn).toBeNull();
    expect(performanceMetrics([0.1]).annualVolatility).toBeNull();
    expect(performanceMetrics([0.1, NaN]).sharpe).toBeNull();
    expect(performanceMetrics([0.1, 0.2]).profitFactor).toBeNull();
    expect(performanceMetrics([0.1, 0.2]).cvar99).toBeNull();
    expect(weightedQuantile([1, 2], [1, 1], 2)).toBeNull();
  });

  it('computes concentration and normalized percentage risk contributions', () => {
    const metrics = concentration([0.5, 0.3, 0.2]);
    expect(metrics.hhi).toBeCloseTo(0.38, 12);
    expect(metrics.gini).toBeCloseTo(0.2, 12);
    expect(metrics.theil).toBeGreaterThan(0);
    expect(metrics.atkinson).toBeGreaterThan(0);
    expect(metrics.shannon).toBeCloseTo(
      -(0.5 * Math.log(0.5) + 0.3 * Math.log(0.3) + 0.2 * Math.log(0.2)),
      12,
    );
    expect(metrics.cr1).toBe(0.5);
    expect(metrics.cr5).toBeCloseTo(1, 12);
    expect(concentration([0, 0]).hhi).toBeNull();
    const contributions = riskContributions(
      [0.5, 0.5],
      [
        [0.04, 0.01],
        [0.01, 0.09],
      ],
    );
    expect(contributions.reduce((sum, value) => sum + value, 0)).toBeCloseTo(
      1,
      12,
    );
    expect(contributions.every((value) => value > 0)).toBe(true);
  });

  it('computes correlation, weighted quantiles and technical indicators', () => {
    const matrix = correlationMatrix([
      [1, 2, 3],
      [2, 4, 6],
      [3, 2, 1],
    ]);
    expect(matrix[0][1]).toBeCloseTo(1, 12);
    expect(matrix[0][2]).toBeCloseTo(-1, 12);
    expect(matrix[0][0]).toBe(1);
    expect(weightedQuantile([1, 2, 3], [1, 2, 1], 0.5)).toBe(2);
    const prices = Array.from({ length: 40 }, (_, index) => 100 + index);
    const indicators = technicalIndicators(prices);
    expect(indicators.sma20[19]).toBeCloseTo(109.5, 12);
    expect(indicators.ema20[19]).toBeCloseTo(109.5, 12);
    expect(indicators.bollinger[19].middle).toBeCloseTo(109.5, 12);
    expect(indicators.bollinger[19].upper).toBeGreaterThan(109.5);
    expect(indicators.rsi14[14]).toBe(100);
    expect(indicators.macd[33].macd).not.toBeNull();
    expect(indicators.macd[33].signal).not.toBeNull();
    expect(indicators.momentum20[20]).toBeCloseTo(120 / 100 - 1, 12);
  });
});

import {
  performanceMetrics,
  priceSeriesMetrics,
  returnsFromPrices,
} from './asset-math';
import type { PriceSeriesMetrics } from './asset-math';

export type BarrierLabel = 1 | 0 | -1;

export interface BacktestInput {
  symbols: string[];
  prices: Record<string, number[]>;
  dates?: string[];
  weightsByDate?: Record<string, Record<string, number>>;
  signal?: {
    type: 'momentum' | 'movingAverage' | 'equalWeight';
    lookback?: number;
    topK?: number;
  };
  rebalanceEvery?: number;
  costBps?: number;
  benchmark?: number[];
  tripleBarrier?: {
    takeProfit: number;
    stopLoss: number;
    maxHold: number;
  };
}

export interface BacktestTrade {
  date: string;
  symbol: string;
  side: 'buy' | 'sell';
  previousWeight: number;
  targetWeight: number;
  notional: number;
  cost: number;
}

export interface BacktestResult {
  equity: number[];
  benchmarkEquity: number[];
  dates?: string[];
  weightsByDate: Record<string, Record<string, number>>;
  trades: BacktestTrade[];
  metrics: PriceSeriesMetrics & {
    totalReturn: number | null;
    turnover: number;
    totalCosts: number;
    benchmarkReturn: number | null;
  };
  monthlyReturns: Array<{ month: string; value: number }>;
  tripleBarrierLabels: Record<string, Array<BarrierLabel | null>>;
}

export interface WalkForwardSplit {
  trainStart: number;
  trainEnd: number;
  testStart: number;
  testEnd: number;
}

const finite = (value: number): value is number => Number.isFinite(value);
const mean = (values: number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);

function normalCdf(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erfc =
    t *
    (0.254829592 +
      t *
        (-0.284496736 +
          t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
    Math.exp(-x * x);
  return 0.5 * (1 + sign * erfc);
}

function normalQuantile(probability: number): number {
  if (probability <= 0) return -Infinity;
  if (probability >= 1) return Infinity;
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416,
  ];
  const low = 0.02425;
  if (probability < low) {
    const q = Math.sqrt(-2 * Math.log(probability));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (probability > 1 - low) return -normalQuantile(1 - probability);
  const q = probability - 0.5;
  const r = q * q;
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) *
      q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  );
}

export function deflatedSharpeRatio(
  sharpe: number,
  trials: number,
  returnsLength: number,
  skew: number,
  kurtosis: number,
): number {
  if (
    ![sharpe, trials, returnsLength, skew, kurtosis].every(finite) ||
    trials < 1 ||
    returnsLength < 2 ||
    !Number.isInteger(trials) ||
    !Number.isInteger(returnsLength)
  )
    return NaN;
  const eulerGamma = 0.5772156649015329;
  const varianceOfSharpe = Math.max(
    1e-16,
    (1 - skew * sharpe + ((kurtosis - 1) / 4) * sharpe * sharpe) /
      (returnsLength - 1),
  );
  const benchmark =
    trials === 1
      ? 0
      : Math.sqrt(varianceOfSharpe) *
        ((1 - eulerGamma) * normalQuantile(1 - 1 / trials) +
          eulerGamma * normalQuantile(1 - 1 / (trials * Math.E)));
  const denominatorSquared =
    1 - skew * sharpe + ((kurtosis - 1) / 4) * sharpe * sharpe;
  if (denominatorSquared <= 0 || !finite(denominatorSquared)) return NaN;
  const z =
    ((sharpe - benchmark) * Math.sqrt(returnsLength - 1)) /
    Math.sqrt(denominatorSquared);
  return Math.max(0, Math.min(1, normalCdf(z)));
}

export function purgedWalkForwardSplits(
  total: number,
  minTrain: number,
  testSize: number,
  purge: number,
  embargo: number,
): WalkForwardSplit[] {
  if (
    ![total, minTrain, testSize, purge, embargo].every(
      (value) => Number.isInteger(value) && value >= 0,
    ) ||
    minTrain <= 0 ||
    testSize <= 0
  )
    throw new RangeError(
      'walk-forward sizes must be nonnegative integers with positive train/test',
    );
  const splits: WalkForwardSplit[] = [];
  for (
    let testStart = minTrain + purge + embargo;
    testStart + testSize <= total;
    testStart += testSize
  ) {
    const trainStart = testStart - minTrain - purge - embargo;
    splits.push({
      trainStart,
      trainEnd: trainStart + minTrain,
      testStart,
      testEnd: testStart + testSize,
    });
  }
  return splits;
}

function signalWeights(
  input: BacktestInput,
  day: number,
  validSymbols: string[],
): Record<string, number> | null {
  const signal = input.signal ?? { type: 'equalWeight' as const };
  const lookback =
    signal.lookback ?? (signal.type === 'movingAverage' ? 20 : 20);
  const topK = signal.topK ?? Math.min(5, input.symbols.length);
  if (
    !Number.isInteger(lookback) ||
    lookback <= 0 ||
    !Number.isInteger(topK) ||
    topK <= 0
  ) {
    throw new RangeError('lookback and topK must be positive integers');
  }
  if (signal.type === 'equalWeight') {
    return Object.fromEntries(
      validSymbols.map((symbol) => [
        symbol,
        1 / Math.max(validSymbols.length, 1),
      ]),
    );
  }
  const ranked = validSymbols
    .map((symbol) => {
      const prices = input.prices[symbol] ?? [];
      if (day >= prices.length || !finite(prices[day]) || prices[day] <= 0)
        return null;
      if (signal.type === 'momentum') {
        if (day < lookback) return null;
        const base = prices[day - lookback];
        if (!finite(base) || base <= 0) return null;
        return { symbol, score: prices[day] / base - 1 };
      }
      const long = signal.lookback ?? 20;
      const short = Math.max(1, Math.floor(long / 2));
      if (day < long) return null;
      const shortWindow = prices.slice(day - short + 1, day + 1);
      const longWindow = prices.slice(day - long + 1, day + 1);
      if (
        shortWindow.length !== short ||
        longWindow.length !== long ||
        shortWindow.some((value) => !finite(value) || value <= 0) ||
        longWindow.some((value) => !finite(value) || value <= 0)
      )
        return null;
      return { symbol, score: mean(shortWindow) / mean(longWindow) - 1 };
    })
    .filter((item): item is { symbol: string; score: number } => item !== null)
    .sort(
      (left, right) =>
        right.score - left.score || left.symbol.localeCompare(right.symbol),
    );
  const selected = ranked.slice(0, Math.min(topK, ranked.length));
  if (selected.length === 0 || selected[0].score <= 0) return {};
  return Object.fromEntries(
    selected.map((item) => [item.symbol, 1 / selected.length]),
  );
}

function explicitWeights(
  input: BacktestInput,
  day: number,
  validSymbols: string[],
): Record<string, number> | null {
  const direct = input.weightsByDate?.[String(day)];
  if (!direct) return null;
  const weights: Record<string, number> = {};
  let total = 0;
  for (const symbol of validSymbols) {
    const value = direct[symbol] ?? 0;
    if (!finite(value) || value < 0)
      throw new RangeError(`invalid weight for ${symbol}`);
    weights[symbol] = value;
    total += value;
  }
  if (total <= 0) return {};
  for (const symbol of validSymbols) weights[symbol] /= total;
  return weights;
}

export function runBacktest(input: BacktestInput): BacktestResult {
  if (
    input.symbols.length === 0 ||
    new Set(input.symbols).size !== input.symbols.length
  ) {
    throw new RangeError('symbols must be nonempty and unique');
  }
  const length = Math.max(
    0,
    ...input.symbols.map((symbol) => input.prices[symbol]?.length ?? 0),
  );
  if (length < 2)
    throw new RangeError('at least two price observations are required');
  const rebalanceEvery = input.rebalanceEvery ?? 21;
  const costBps = input.costBps ?? 0;
  if (
    !Number.isInteger(rebalanceEvery) ||
    rebalanceEvery <= 0 ||
    !finite(costBps) ||
    costBps < 0
  )
    throw new RangeError('invalid rebalance frequency or cost');
  if (input.benchmark !== undefined && input.benchmark.length !== length) {
    throw new RangeError('benchmark length must match price length');
  }
  const equity = Array<number>(length).fill(1);
  const benchmarkEquity = Array<number>(length).fill(1);
  const appliedWeights: Record<string, Record<string, number>> = {};
  const trades: BacktestTrade[] = [];
  const lastValid = new Map<string, number>();
  let cash = 1;
  let benchmarkValue = 1;
  const benchmarkBase = input.benchmark?.find(
    (value) => finite(value) && value > 0,
  );
  let totalCosts = 0;
  let turnover = 0;
  let positions: Record<string, number> = {};
  let pending: Record<string, number> | null = null;

  for (let day = 0; day < length; day += 1) {
    const validSymbols = input.symbols.filter((symbol) => {
      const price = input.prices[symbol]?.[day];
      return finite(price) && price > 0;
    });
    if (day > 0) {
      let portfolioValue = cash;
      for (const symbol of input.symbols) {
        const price = input.prices[symbol]?.[day];
        if (finite(price) && price > 0) lastValid.set(symbol, price);
        const markedPrice =
          finite(price) && price > 0 ? price : lastValid.get(symbol);
        if (markedPrice !== undefined)
          portfolioValue += (positions[symbol] ?? 0) * markedPrice;
      }
      equity[day] = portfolioValue;
    }
    const benchmarkPrice = input.benchmark?.[day];
    if (
      benchmarkBase !== undefined &&
      benchmarkPrice !== undefined &&
      finite(benchmarkPrice) &&
      benchmarkPrice > 0
    ) {
      benchmarkValue = benchmarkPrice / benchmarkBase;
    }
    benchmarkEquity[day] = benchmarkValue;

    if (pending !== null) {
      const before =
        cash +
        input.symbols.reduce((sum, symbol) => {
          const price = input.prices[symbol]?.[day];
          return (
            sum +
            (positions[symbol] ?? 0) *
              (finite(price) && price > 0
                ? price
                : (lastValid.get(symbol) ?? 0))
          );
        }, 0);
      const target: Record<string, number> = {};
      const validTotal = Object.values(pending).reduce(
        (sum, value) => sum + value,
        0,
      );
      for (const symbol of input.symbols) {
        if (validSymbols.includes(symbol) && validTotal > 0) {
          target[symbol] = (pending[symbol] ?? 0) / validTotal;
        } else {
          target[symbol] = 0;
        }
      }
      const costRate = costBps / 10000;
      let dayCost = 0;
      let dayTurnover = 0;
      const nextPositions: Record<string, number> = {};
      for (const symbol of input.symbols) {
        const price = input.prices[symbol]?.[day];
        if (!validSymbols.includes(symbol)) {
          nextPositions[symbol] = positions[symbol] ?? 0;
          continue;
        }
        const currentValue = (positions[symbol] ?? 0) * price;
        const desiredValue = target[symbol] * before;
        const tradedValue = Math.abs(desiredValue - currentValue);
        const cost = tradedValue * costRate;
        dayCost += cost;
        dayTurnover += tradedValue / Math.max(before, 1e-15) / 2;
        if (tradedValue > 1e-14) {
          trades.push({
            date: String(day),
            symbol,
            side: desiredValue >= currentValue ? 'buy' : 'sell',
            previousWeight: currentValue / Math.max(before, 1e-15),
            targetWeight: target[symbol],
            notional: tradedValue,
            cost,
          });
        }
        nextPositions[symbol] =
          Math.max(
            0,
            desiredValue - Math.sign(desiredValue - currentValue) * cost,
          ) / price;
      }
      cash = Math.max(
        0,
        before -
          input.symbols.reduce((sum, symbol) => {
            const price = input.prices[symbol]?.[day];
            const markedPrice =
              finite(price) && price > 0 ? price : (lastValid.get(symbol) ?? 0);
            return sum + (nextPositions[symbol] ?? 0) * markedPrice;
          }, 0),
      );
      positions = nextPositions;
      totalCosts += dayCost;
      turnover += dayTurnover;
      appliedWeights[String(day)] = { ...target };
      pending = null;
    }
    const endValue =
      cash +
      input.symbols.reduce((sum, symbol) => {
        const price = input.prices[symbol]?.[day];
        return (
          sum +
          (positions[symbol] ?? 0) *
            (finite(price) && price > 0 ? price : (lastValid.get(symbol) ?? 0))
        );
      }, 0);
    equity[day] = day === 0 ? 1 : endValue;
    const isSignalDay = day % rebalanceEvery === 0;
    const explicit = input.weightsByDate
      ? explicitWeights(input, day, validSymbols)
      : null;
    if (explicit) pending = explicit;
    else if (!input.weightsByDate && isSignalDay)
      pending = signalWeights(input, day, validSymbols);
  }

  const returns = returnsFromPrices(equity);
  const priceMetrics = priceSeriesMetrics(equity);
  const tripleBarrierLabels: Record<string, Array<BarrierLabel | null>> = {};
  for (const symbol of input.symbols) {
    const prices = input.prices[symbol] ?? [];
    tripleBarrierLabels[symbol] = tripleBarrierLabelsForPrices(
      prices,
      input.tripleBarrier,
    );
  }
  return {
    equity,
    benchmarkEquity,
    ...(input.dates ? { dates: [...input.dates] } : {}),
    weightsByDate: appliedWeights,
    trades,
    metrics: {
      ...performanceMetrics(returns),
      totalReturn:
        equity.length > 1 ? equity[equity.length - 1] / equity[0] - 1 : null,
      turnover,
      totalCosts,
      benchmarkReturn:
        benchmarkEquity.length > 1
          ? benchmarkEquity[benchmarkEquity.length - 1] - 1
          : null,
      maxDrawdownStart: priceMetrics.maxDrawdownStart,
      maxDrawdownEnd: priceMetrics.maxDrawdownEnd,
    },
    monthlyReturns: monthlyFromEquity(equity, input.dates),
    tripleBarrierLabels,
  };
}

function tripleBarrierLabelsForPrices(
  prices: number[],
  barrier: BacktestInput['tripleBarrier'],
): Array<BarrierLabel | null> {
  const labels: Array<BarrierLabel | null> = Array.from(
    { length: prices.length },
    () => null,
  );
  if (!barrier) return labels;
  const { takeProfit, stopLoss, maxHold } = barrier;
  if (
    !finite(takeProfit) ||
    !finite(stopLoss) ||
    takeProfit <= 0 ||
    stopLoss <= 0 ||
    !Number.isInteger(maxHold) ||
    maxHold <= 0
  )
    throw new RangeError('invalid triple barrier');
  for (let entry = 0; entry < prices.length; entry += 1) {
    const entryPrice = prices[entry];
    if (!finite(entryPrice) || entryPrice <= 0) continue;
    for (
      let hold = 1;
      hold <= maxHold && entry + hold < prices.length;
      hold += 1
    ) {
      const price = prices[entry + hold];
      if (!finite(price) || price <= 0) continue;
      if (price / entryPrice - 1 >= takeProfit) {
        labels[entry] = 1;
        break;
      }
      if (price / entryPrice - 1 <= -stopLoss) {
        labels[entry] = -1;
        break;
      }
      if (hold === maxHold) labels[entry] = 0;
    }
  }
  return labels;
}

function monthlyFromEquity(
  equity: number[],
  dates?: string[],
): Array<{ month: string; value: number }> {
  if (dates !== undefined && dates.length !== equity.length)
    throw new RangeError('dates length must match price length');
  const months = new Map<string, { first: number; last: number }>();
  for (let index = 1; index < equity.length; index += 1) {
    const parsed = dates?.[index] ? new Date(dates[index]) : null;
    const month =
      parsed && Number.isFinite(parsed.getTime())
        ? `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, '0')}`
        : `P${Math.floor((index - 1) / 21) + 1}`;
    const existing = months.get(month);
    months.set(month, { first: existing?.first ?? index - 1, last: index });
  }
  return [...months].map(([month, range]) => ({
    month,
    value: equity[range.last] / equity[range.first] - 1,
  }));
}

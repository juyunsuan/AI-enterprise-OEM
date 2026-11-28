export type OptimizationMethod =
  | 'equal'
  | 'inverseVolatility'
  | 'minVariance'
  | 'riskParity'
  | 'hrp'
  | 'monteCarlo';

export type WeightBounds = [number, number] | { min: number; max: number };

export interface OptimizePortfolioInput {
  weights: number[];
  expectedReturns: number[];
  covariances: number[][];
  method: OptimizationMethod;
  bounds?: WeightBounds | WeightBounds[];
  monteCarloSamples?: number;
  seed?: number;
}

export interface OptimizationResult {
  weights: number[];
  method: OptimizationMethod;
  expectedReturn: number | null;
  expectedVolatility: number | null;
  sharpe: number | null;
  turnover: number;
  notes: string[];
}

interface Bounds {
  min: number;
  max: number;
}

const finite = (value: number): value is number => Number.isFinite(value);

function parseBounds(
  input: WeightBounds | WeightBounds[] | undefined,
  size: number,
): Bounds[] {
  if (input === undefined)
    return Array.from({ length: size }, () => ({ min: 0, max: 1 }));
  const entries =
    Array.isArray(input) && (input.length === 0 || typeof input[0] === 'number')
      ? Array.from({ length: size }, () => input as [number, number])
      : Array.isArray(input)
        ? (input as WeightBounds[])
        : Array.from({ length: size }, () => input);
  if (entries.length !== size)
    throw new RangeError('bounds length must equal asset count');
  return entries.map((entry) => {
    const bounds: Bounds = Array.isArray(entry)
      ? { min: entry[0], max: entry[1] }
      : { min: entry.min, max: entry.max };
    if (
      !finite(bounds.min) ||
      !finite(bounds.max) ||
      bounds.min < 0 ||
      bounds.max > 1 ||
      bounds.min > bounds.max
    ) {
      throw new RangeError(
        'bounds must be finite long-only weights with min <= max',
      );
    }
    return bounds;
  });
}

export function projectWeights(values: number[], bounds: Bounds[]): number[] {
  if (
    values.length !== bounds.length ||
    values.some((value) => !finite(value))
  ) {
    throw new RangeError('invalid weight vector');
  }
  const minSum = bounds.reduce((sum, bound) => sum + bound.min, 0);
  const maxSum = bounds.reduce((sum, bound) => sum + bound.max, 0);
  if (minSum > 1 + 1e-12 || maxSum < 1 - 1e-12)
    throw new RangeError('bounds are infeasible');
  const magnitude = Math.max(...values.map((value) => Math.abs(value)));
  let low = -magnitude - 1;
  let high = magnitude + 1;
  const at = (offset: number) =>
    values.map((value, index) =>
      Math.max(bounds[index].min, Math.min(bounds[index].max, value + offset)),
    );
  for (let iteration = 0; iteration < 100; iteration += 1) {
    const middle = (low + high) / 2;
    const sum = at(middle).reduce((total, value) => total + value, 0);
    if (sum > 1) high = middle;
    else low = middle;
  }
  const projected = at((low + high) / 2);
  const residual = 1 - projected.reduce((sum, value) => sum + value, 0);
  if (Math.abs(residual) > 1e-12) {
    const candidates = projected
      .map((value, index) => ({
        index,
        room:
          residual > 0 ? bounds[index].max - value : value - bounds[index].min,
      }))
      .filter((candidate) => candidate.room > 1e-12);
    const totalRoom = candidates.reduce(
      (sum, candidate) => sum + candidate.room,
      0,
    );
    if (totalRoom > 0) {
      for (const candidate of candidates) {
        projected[candidate.index] += (residual * candidate.room) / totalRoom;
      }
    }
  }
  return projected;
}

function portfolioValues(
  weights: number[],
  returns: number[],
  covariance: number[][],
) {
  const expectedReturn = weights.reduce(
    (sum, weight, index) => sum + weight * returns[index],
    0,
  );
  const products = covariance.map((row, index) =>
    row.reduce(
      (sum, value, column) => sum + weights[index] * value * weights[column],
      0,
    ),
  );
  const expectedVolatility = Math.sqrt(
    Math.max(
      0,
      weights.reduce(
        (sum, weight, index) => sum + weight * products[index],
        0,
      ) * 252,
    ),
  );
  return { expectedReturn, expectedVolatility };
}

function pairwiseDescent(
  initial: number[],
  covariance: number[][],
  returns: number[],
  bounds: Bounds[],
  reward = 0,
): number[] {
  const weights = projectWeights(initial, bounds);
  const size = weights.length;
  for (let iteration = 0; iteration < 2000; iteration += 1) {
    let largestChange = 0;
    for (let left = 0; left < size - 1; left += 1) {
      for (let right = left + 1; right < size; right += 1) {
        const minimum = Math.max(
          bounds[left].min - weights[left],
          weights[right] - bounds[right].max,
        );
        const maximum = Math.min(
          bounds[left].max - weights[left],
          weights[right] - bounds[right].min,
        );
        if (maximum - minimum <= 1e-14) continue;
        const products = covariance.map((row, index) =>
          row.reduce(
            (sum, value, column) =>
              sum + weights[index] * value * weights[column],
            0,
          ),
        );
        const derivative = products[left] - products[right];
        const curvature =
          covariance[left][left] +
          covariance[right][right] -
          2 * covariance[left][right];
        let delta =
          curvature > 1e-16
            ? (reward * (returns[left] - returns[right]) - derivative) /
              curvature
            : reward * (returns[left] - returns[right]) >= 0
              ? maximum
              : minimum;
        delta = Math.max(minimum, Math.min(maximum, delta));
        weights[left] += delta;
        weights[right] -= delta;
        largestChange = Math.max(largestChange, Math.abs(delta));
      }
    }
    if (largestChange < 1e-11) break;
  }
  return projectWeights(weights, bounds);
}

function riskParity(
  initial: number[],
  covariance: number[][],
  bounds: Bounds[],
): number[] {
  const size = initial.length;
  let weights = projectWeights(initial, bounds);
  const budgets = Array<number>(size).fill(1 / size);
  for (let iteration = 0; iteration < 2000; iteration += 1) {
    let change = 0;
    for (let index = 0; index < size; index += 1) {
      const diagonal = Math.max(covariance[index][index], 1e-16);
      const otherExposure = covariance.reduce(
        (sum, row, rowIndex) =>
          rowIndex === index ? sum : sum + weights[rowIndex] * row[index],
        0,
      );
      const a = diagonal;
      const b = weights[index] * (otherExposure + covariance[index][index]);
      const c =
        weights[index] ** 2 +
        2 * weights[index] * otherExposure -
        budgets[index] ** 2;
      const root = Math.max(
        0,
        (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a),
      );
      const next = Math.max(
        bounds[index].min,
        Math.min(bounds[index].max, root),
      );
      change = Math.max(change, Math.abs(next - weights[index]));
      weights[index] = next;
    }
    weights = projectWeights(weights, bounds);
    if (change < 1e-11) break;
  }
  return weights;
}

function inverseVolatility(covariance: number[][], bounds: Bounds[]): number[] {
  const scores = covariance.map(
    (row, index) => 1 / Math.sqrt(Math.max(row[index], 1e-16)),
  );
  const total = scores.reduce((sum, value) => sum + value, 0);
  return projectWeights(
    scores.map((value) => value / total),
    bounds,
  );
}

interface HierarchyNode {
  items: number[];
  left?: HierarchyNode;
  right?: HierarchyNode;
}

function hierarchicalRiskParity(covariance: number[][]): number[] {
  const size = covariance.length;
  let clusters: HierarchyNode[] = Array.from({ length: size }, (_, index) => ({
    items: [index],
  }));
  const distances = covariance.map((row, left) =>
    row.map((value, right) => {
      if (left === right) return 0;
      const correlation =
        value /
        Math.sqrt(
          Math.max(1e-16, covariance[left][left] * covariance[right][right]),
        );
      return Math.sqrt(
        Math.max(0, (1 - Math.max(-1, Math.min(1, correlation))) / 2),
      );
    }),
  );
  while (clusters.length > 1) {
    let best: [number, number] = [0, 1];
    let distance = Infinity;
    for (let left = 0; left < clusters.length - 1; left += 1) {
      for (let right = left + 1; right < clusters.length; right += 1) {
        let sum = 0;
        for (const a of clusters[left].items)
          for (const b of clusters[right].items) sum += distances[a][b];
        const candidate =
          sum / (clusters[left].items.length * clusters[right].items.length);
        if (candidate < distance) {
          distance = candidate;
          best = [left, right];
        }
      }
    }
    const left = clusters[best[0]];
    const right = clusters[best[1]];
    clusters = clusters.filter(
      (_, index) => index !== best[0] && index !== best[1],
    );
    clusters.push({ items: [...left.items, ...right.items], left, right });
  }
  const result = Array<number>(size).fill(0);
  const allocate = (node: HierarchyNode): Array<[number, number]> => {
    if (!node.left || !node.right) return [[node.items[0], 1]];
    const leftVariance = node.left.items.reduce(
      (sum, item) => sum + covariance[item][item],
      0,
    );
    const rightVariance = node.right.items.reduce(
      (sum, item) => sum + covariance[item][item],
      0,
    );
    const leftAllocation =
      rightVariance > 0
        ? rightVariance / Math.max(leftVariance + rightVariance, 1e-16)
        : 0.5;
    return [
      ...allocate(node.left).map(
        ([item, value]) => [item, value * leftAllocation] as [number, number],
      ),
      ...allocate(node.right).map(
        ([item, value]) =>
          [item, value * (1 - leftAllocation)] as [number, number],
      ),
    ];
  };
  for (const [index, value] of allocate(clusters[0])) result[index] = value;
  return result;
}

function randomGenerator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function validateInput(input: OptimizePortfolioInput): Bounds[] {
  const size = input.weights.length;
  if (
    size === 0 ||
    input.expectedReturns.length !== size ||
    input.covariances.length !== size ||
    input.weights.some((value) => !finite(value) || value < 0) ||
    input.expectedReturns.some((value) => !finite(value)) ||
    input.covariances.some(
      (row) => row.length !== size || row.some((value) => !finite(value)),
    ) ||
    input.covariances.some((row, index) => row[index] < 0)
  )
    throw new RangeError('invalid portfolio dimensions or values');
  const bounds = parseBounds(input.bounds, size);
  if (input.weights.reduce((sum, value) => sum + value, 0) <= 0)
    throw new RangeError('current weights must have positive sum');
  return bounds;
}

export function optimizePortfolio(
  input: OptimizePortfolioInput,
): OptimizationResult {
  const bounds = validateInput(input);
  const { weights: current, expectedReturns, covariances, method } = input;
  const size = current.length;
  const equal = projectWeights(Array<number>(size).fill(1), bounds);
  let optimized: number[];
  let notes: string[] = [];
  switch (method) {
    case 'equal':
      optimized = equal;
      break;
    case 'inverseVolatility':
      optimized = inverseVolatility(covariances, bounds);
      break;
    case 'minVariance':
      optimized = pairwiseDescent(equal, covariances, expectedReturns, bounds);
      notes = ['投影坐标下降，权重和为 1'];
      break;
    case 'riskParity':
      optimized = riskParity(equal, covariances, bounds);
      notes = ['等风险预算坐标下降；边界约束可能导致风险贡献不完全相等'];
      break;
    case 'hrp':
      optimized = projectWeights(hierarchicalRiskParity(covariances), bounds);
      notes = ['层次聚类后递归二分，最终投影至可行边界'];
      break;
    case 'monteCarlo': {
      const samples = input.monteCarloSamples ?? 10000;
      if (!Number.isInteger(samples) || samples <= 0)
        throw new RangeError('monteCarloSamples must be a positive integer');
      const random = randomGenerator(input.seed ?? 42);
      optimized = equal;
      let bestSharpe = -Infinity;
      for (let sample = 0; sample < samples; sample += 1) {
        const raw = Array.from(
          { length: size },
          () => -Math.log(Math.max(1e-15, random())),
        );
        const total = raw.reduce((sum, value) => sum + value, 0);
        const candidate = projectWeights(
          raw.map((value) => value / total),
          bounds,
        );
        const values = portfolioValues(candidate, expectedReturns, covariances);
        const sharpe =
          values.expectedVolatility > 0
            ? values.expectedReturn / values.expectedVolatility
            : -Infinity;
        if (sharpe > bestSharpe) {
          bestSharpe = sharpe;
          optimized = candidate;
        }
      }
      notes = [`固定种子 ${input.seed ?? 42}，采样 ${samples} 个可行组合`];
      break;
    }
  }
  const normalizedCurrent = projectWeights(current, bounds);
  const values = portfolioValues(optimized, expectedReturns, covariances);
  return {
    weights: optimized,
    method,
    expectedReturn: values.expectedReturn,
    expectedVolatility: values.expectedVolatility,
    sharpe:
      values.expectedVolatility > 0
        ? values.expectedReturn / values.expectedVolatility
        : null,
    turnover:
      optimized.reduce(
        (sum, weight, index) =>
          sum + Math.abs(weight - normalizedCurrent[index]),
        0,
      ) / 2,
    notes,
  };
}

export function frontierPoints(
  expectedReturns: number[],
  covariances: number[][],
  bounds?: WeightBounds | WeightBounds[],
  count = 12,
): OptimizationResult[] {
  if (!Number.isInteger(count) || count <= 0)
    throw new RangeError('count must be a positive integer');
  const size = expectedReturns.length;
  const equal = Array<number>(size).fill(1);
  const parsed = validateInput({
    weights: equal,
    expectedReturns,
    covariances,
    bounds,
    method: 'minVariance',
  });
  const candidates = new Map<string, number[]>();
  for (let index = 0; index <= 80; index += 1) {
    const reward = index === 0 ? 0 : 10 ** (-8 + (16 * index) / 80);
    const weights = pairwiseDescent(
      equal,
      covariances,
      expectedReturns,
      parsed,
      reward,
    );
    const key = weights.map((value) => value.toFixed(10)).join(',');
    candidates.set(key, weights);
  }
  const values = [...candidates.values()].map((weights) => ({
    weights,
    ...portfolioValues(weights, expectedReturns, covariances),
  }));
  const byReturn = new Map<number, (typeof values)[number]>();
  for (const candidate of values) {
    const key = Number(candidate.expectedReturn.toFixed(10));
    const previous = byReturn.get(key);
    if (!previous || candidate.expectedVolatility < previous.expectedVolatility)
      byReturn.set(key, candidate);
  }
  const frontier = [...byReturn.values()].sort(
    (left, right) => left.expectedReturn - right.expectedReturn,
  );
  const selected: typeof values = [];
  for (let index = 0; index < Math.min(count, frontier.length); index += 1) {
    const position =
      frontier.length === 1
        ? 0
        : Math.round(
            (index * (frontier.length - 1)) /
              (Math.min(count, frontier.length) - 1),
          );
    selected.push(frontier[position]);
  }
  return selected.map((candidate) => ({
    weights: candidate.weights,
    method: 'minVariance',
    expectedReturn: candidate.expectedReturn,
    expectedVolatility: candidate.expectedVolatility,
    sharpe:
      candidate.expectedVolatility > 0
        ? candidate.expectedReturn / candidate.expectedVolatility
        : null,
    turnover: 0,
    notes: ['有效前沿采样点'],
  }));
}

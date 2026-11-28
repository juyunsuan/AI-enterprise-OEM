export type ScorecardSample = Record<string, unknown>;
export type SplitName = 'train' | 'test' | 'oot';

export type ScorecardFeatureSpec = {
  name: string;
  type?: 'numeric' | 'categorical';
  bins?: number;
  categories?: string[];
};

export type ScorecardOptions = {
  bins?: number;
  binCount?: number;
  maxBins?: number;
  minBinSamples?: number;
  minSamples?: number;
  l2?: number;
  l2Regularization?: number;
  maxIterations?: number;
  tolerance?: number;
  baseScore?: number;
  baseOdds?: number;
  pdo?: number;
  trainRatio?: number;
  testRatio?: number;
  ootRatio?: number;
  seed?: number;
  splitBy?: string;
};

export type ScorecardConfig = ScorecardOptions;

export type ScorecardBin = {
  index: number;
  kind: 'range' | 'category' | 'missing' | 'other';
  label: string;
  lower: number | null;
  upper: number | null;
  values: string[];
  count: number;
  good: number;
  bad: number;
  badRate: number;
  woe: number;
  iv: number;
};

export type FeatureBins = {
  feature: string;
  type: 'numeric' | 'categorical';
  bins: ScorecardBin[];
  missingBin: ScorecardBin | null;
  iv: number;
  warnings: string[];
};

export type ScorecardCoefficient = {
  feature: string;
  coefficient: number;
  standardizedCoefficient: number;
  mean: number;
  scale: number;
};

export type BinaryMetrics = {
  count: number;
  positives: number;
  auc: number | null;
  ks: number | null;
  gini: number | null;
  psi: number | null;
};

export type ScorecardMetrics = {
  train: BinaryMetrics;
  test: BinaryMetrics | null;
  oot: BinaryMetrics | null;
};

export type ScorecardScale = {
  baseScore: number;
  baseOdds: number;
  pdo: number;
  factor: number;
  offset: number;
  method: 'logit';
};

export type ScorecardRow = {
  index: number;
  id: string | null;
  split: SplitName;
  label: number;
  probability: number;
  score: number;
  linearPredictor: number;
  features: Record<string, number>;
};

export type ScorecardModel = {
  bins: FeatureBins[];
  coefficients: ScorecardCoefficient[];
  intercept: number;
  scale: ScorecardScale;
  metrics: ScorecardMetrics;
  rows: ScorecardRow[];
  warnings: string[];
};

type NumericPoint = { index: number; value: number };
type RawBin = {
  kind: ScorecardBin['kind'];
  label: string;
  lower: number | null;
  upper: number | null;
  values: string[];
  indices: number[];
};

type WorkingRow = {
  sample: ScorecardSample;
  label: number;
  sourceIndex: number;
  split: SplitName;
  woe: number[];
};

function numericValue(value: unknown): number | undefined {
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function labelValue(value: unknown): number | undefined {
  if (value === true || value === 1 || value === '1') return 1;
  if (value === false || value === 0 || value === '0') return 0;
  const parsed = numericValue(value);
  return parsed === 0 || parsed === 1 ? parsed : undefined;
}

function textValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value === '' ? undefined : value;
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  return undefined;
}

function normalizeFeatures(
  features: readonly (string | ScorecardFeatureSpec)[],
): ScorecardFeatureSpec[] {
  return features.map((feature) =>
    typeof feature === 'string' ? { name: feature } : { ...feature },
  );
}

function quantile(sorted: readonly number[], probability: number): number {
  if (sorted.length === 0) return 0;
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function makeNumericBins(points: NumericPoint[], maxBins: number): RawBin[] {
  const sorted = points.map((point) => point.value).sort((a, b) => a - b);
  const unique = [...new Set(sorted)];
  const upperBounds: Array<number | null> = [];
  if (unique.length <= maxBins) {
    upperBounds.push(...unique);
  } else {
    for (let index = 1; index < maxBins; index += 1) {
      const edge = quantile(sorted, index / maxBins);
      if (
        edge > unique[0] &&
        edge < unique[unique.length - 1] &&
        !upperBounds.includes(edge)
      ) {
        upperBounds.push(edge);
      }
    }
    upperBounds.push(null);
  }
  upperBounds.sort((a, b) => {
    if (a === null) return 1;
    if (b === null) return -1;
    return a - b;
  });

  let previous: number | null = null;
  return upperBounds.map((upper) => {
    const lower = previous;
    const indices = points
      .filter(
        (point) =>
          (lower === null || point.value > lower) &&
          (upper === null || point.value <= upper),
      )
      .map((point) => point.index);
    const label =
      lower === null && upper !== null
        ? `<= ${upper}`
        : lower !== null && upper !== null
          ? `(${lower}, ${upper}]`
          : lower !== null
            ? `> ${lower}`
            : 'all';
    previous = upper;
    return { kind: 'range', label, lower, upper, values: [], indices };
  });
}

function makeCategoricalBins(
  points: Array<{ index: number; value: string }>,
  categories?: string[],
): RawBin[] {
  const values = categories ?? [...new Set(points.map((point) => point.value))];
  return values.map((value) => ({
    kind: 'category',
    label: value,
    lower: null,
    upper: null,
    values: [value],
    indices: points
      .filter((point) => point.value === value)
      .map((point) => point.index),
  }));
}

/** Smoothed WOE used by the scorecard bins. */
export function calculateWoe(
  good: number,
  bad: number,
  goodTotal: number,
  badTotal: number,
): number {
  if (goodTotal <= 0 || badTotal <= 0) return 0;
  const goodDistribution = (good + 0.5) / (goodTotal + 0.5);
  const badDistribution = (bad + 0.5) / (badTotal + 0.5);
  return Math.log(goodDistribution / badDistribution);
}

export function informationValue(bins: readonly ScorecardBin[]): number {
  return Math.max(
    0,
    bins.reduce(
      (sum, bin) =>
        sum +
        (bin.good /
          Math.max(
            1,
            bins.reduce((total, item) => total + item.good, 0),
          ) -
          bin.bad /
            Math.max(
              1,
              bins.reduce((total, item) => total + item.bad, 0),
            )) *
          bin.woe,
      0,
    ),
  );
}

function buildFeatureBins(
  samples: readonly ScorecardSample[],
  labels: readonly number[],
  spec: ScorecardFeatureSpec,
  options: ScorecardOptions,
): FeatureBins {
  const warnings: string[] = [];
  const values = samples.map((sample) => sample[spec.name]);
  const numericPoints = values
    .map((value, index) => ({ value: numericValue(value), index }))
    .filter((point): point is NumericPoint => point.value !== undefined);
  const nonMissing = values.filter(
    (value) => value !== undefined && value !== null && value !== '',
  ).length;
  const inferredNumeric =
    nonMissing > 0 && numericPoints.length / nonMissing >= 0.8;
  const type = spec.type ?? (inferredNumeric ? 'numeric' : 'categorical');
  const maxBins = Math.max(
    2,
    Math.floor(
      spec.bins ?? options.maxBins ?? options.bins ?? options.binCount ?? 5,
    ),
  );
  const minBinSamples = Math.max(1, Math.floor(options.minBinSamples ?? 5));
  const missingIndices = values
    .map((value, index) => ({ value, index }))
    .filter(
      (point) =>
        point.value === undefined || point.value === null || point.value === '',
    )
    .map((point) => point.index);

  let rawBins: RawBin[];
  if (type === 'numeric') {
    rawBins = makeNumericBins(numericPoints, maxBins);
  } else {
    const categoricalPoints = values
      .map((value, index) => ({ value: textValue(value), index }))
      .filter(
        (point): point is { index: number; value: string } =>
          point.value !== undefined,
      );
    rawBins = makeCategoricalBins(categoricalPoints, spec.categories);
  }

  const allRawBins: RawBin[] = [...rawBins];
  if (missingIndices.length > 0) {
    allRawBins.push({
      kind: 'missing',
      label: 'Missing',
      lower: null,
      upper: null,
      values: [],
      indices: missingIndices,
    });
  }
  const goodTotal = labels.reduce(
    (sum, label) => sum + (label === 0 ? 1 : 0),
    0,
  );
  const badTotal = labels.length - goodTotal;
  const bins: ScorecardBin[] = allRawBins.map((bin, index) => {
    const bad = bin.indices.reduce(
      (sum, sampleIndex) => sum + labels[sampleIndex],
      0,
    );
    const good = bin.indices.length - bad;
    const woe = calculateWoe(good, bad, goodTotal, badTotal);
    const goodDistribution =
      goodTotal > 0 ? (good + 0.5) / (goodTotal + 0.5 * allRawBins.length) : 0;
    const badDistribution =
      badTotal > 0 ? (bad + 0.5) / (badTotal + 0.5 * allRawBins.length) : 0;
    return {
      index,
      kind: bin.kind,
      label: bin.label,
      lower: bin.lower,
      upper: bin.upper,
      values: bin.values,
      count: bin.indices.length,
      good,
      bad,
      badRate: bin.indices.length > 0 ? bad / bin.indices.length : 0,
      woe,
      iv: (goodDistribution - badDistribution) * woe,
    };
  });
  const missingBin = bins.find((bin) => bin.kind === 'missing') ?? null;
  const regularBins = bins.filter((bin) => bin.kind !== 'missing');
  if (regularBins.some((bin) => bin.count < minBinSamples)) {
    warnings.push(
      `${spec.name} 存在小于 ${minBinSamples} 条样本的分箱，WOE 已做平滑`,
    );
  }
  if (type === 'categorical' && regularBins.length > 50) {
    warnings.push(`${spec.name} 类别过多，建议合并低频类别`);
  }
  if (missingBin) warnings.push(`${spec.name} 含缺失值，已单列 Missing 分箱`);
  if (goodTotal === 0 || badTotal === 0)
    warnings.push(`${spec.name} 的标签单一，WOE/IV 不具区分度`);

  return {
    feature: spec.name,
    type,
    bins: regularBins,
    missingBin,
    iv: Math.max(
      0,
      bins.reduce((sum, bin) => sum + bin.iv, 0),
    ),
    warnings,
  };
}

function binForValue(
  feature: FeatureBins,
  value: unknown,
): ScorecardBin | undefined {
  if (value === undefined || value === null || value === '')
    return feature.missingBin ?? undefined;
  if (feature.type === 'numeric') {
    const numeric = numericValue(value);
    if (numeric === undefined)
      return feature.missingBin ?? feature.bins[feature.bins.length - 1];
    return (
      feature.bins.find((bin) => bin.upper === null || numeric <= bin.upper) ??
      feature.bins[feature.bins.length - 1]
    );
  }
  const text = textValue(value);
  return feature.bins.find((bin) => bin.values.includes(text ?? ''));
}

function woeForValue(feature: FeatureBins, value: unknown): number {
  return binForValue(feature, value)?.woe ?? 0;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function splitLabels(
  labels: readonly number[],
  options: ScorecardOptions,
): SplitName[] {
  const trainRatio = Math.max(0, Math.min(1, options.trainRatio ?? 0.6));
  const testRatio = Math.max(
    0,
    Math.min(1 - trainRatio, options.testRatio ?? 0.2),
  );
  const random = seededRandom(options.seed ?? 42);
  const splits: SplitName[] = Array.from(
    { length: labels.length },
    () => 'oot',
  );
  for (const label of [0, 1]) {
    const indices = labels
      .map((value, index) => ({ value, index }))
      .filter((item) => item.value === label)
      .map((item) => item.index);
    const shuffled = shuffle(indices, random);
    const trainCount = Math.min(
      shuffled.length,
      Math.max(1, Math.round(shuffled.length * trainRatio)),
    );
    const testCount = Math.min(
      shuffled.length - trainCount,
      Math.round(shuffled.length * testRatio),
    );
    shuffled.slice(0, trainCount).forEach((index) => (splits[index] = 'train'));
    shuffled
      .slice(trainCount, trainCount + testCount)
      .forEach((index) => (splits[index] = 'test'));
  }
  return splits;
}

function sigmoid(value: number): number {
  if (value >= 0) return 1 / (1 + Math.exp(-value));
  const exponential = Math.exp(value);
  return exponential / (1 + exponential);
}

function solveLinearSystem(
  matrix: number[][],
  vector: number[],
): number[] | null {
  const size = vector.length;
  const augmented = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column]))
        pivot = row;
    }
    if (Math.abs(augmented[pivot][column]) < 1e-12) return null;
    [augmented[column], augmented[pivot]] = [
      augmented[pivot],
      augmented[column],
    ];
    const divisor = augmented[column][column];
    for (let entry = column; entry <= size; entry += 1)
      augmented[column][entry] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      for (let entry = column; entry <= size; entry += 1) {
        augmented[row][entry] -= factor * augmented[column][entry];
      }
    }
  }
  return augmented.map((row) => row[size]);
}

function fitLogistic(
  rows: readonly WorkingRow[],
  l2: number,
  maxIterations: number,
  tolerance: number,
): { standardized: number[]; converged: boolean } {
  const width = rows[0]?.woe.length ?? 0;
  const means = Array.from({ length: width }, () => 0);
  const scales = Array.from({ length: width }, () => 0);
  if (rows.length === 0)
    return {
      standardized: Array.from({ length: width + 1 }, () => 0),
      converged: false,
    };
  for (const row of rows) {
    row.woe.forEach((value, index) => (means[index] += value / rows.length));
  }
  for (const row of rows) {
    row.woe.forEach(
      (value, index) =>
        (scales[index] += (value - means[index]) ** 2 / rows.length),
    );
  }
  const standardDeviations = scales.map((value) =>
    value > 1e-12 ? Math.sqrt(value) : 1,
  );
  const design = rows.map((row) => [
    1,
    ...row.woe.map(
      (value, index) => (value - means[index]) / standardDeviations[index],
    ),
  ]);
  let beta = Array.from({ length: width + 1 }, () => 0);
  let converged = false;
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const hessian = Array.from({ length: width + 1 }, () =>
      Array.from({ length: width + 1 }, () => 0),
    );
    const gradient = Array.from({ length: width + 1 }, () => 0);
    design.forEach((values, rowIndex) => {
      const probability = sigmoid(
        values.reduce((sum, value, index) => sum + value * beta[index], 0),
      );
      const weight = Math.max(1e-8, probability * (1 - probability));
      const residual = rows[rowIndex].label - probability;
      for (let left = 0; left <= width; left += 1) {
        gradient[left] += values[left] * residual;
        for (let right = 0; right <= width; right += 1) {
          hessian[left][right] += values[left] * values[right] * weight;
        }
      }
    });
    for (let index = 1; index <= width; index += 1) hessian[index][index] += l2;
    const delta = solveLinearSystem(hessian, gradient);
    if (!delta) break;
    beta = beta.map((value, index) =>
      Math.max(-30, Math.min(30, value + delta[index])),
    );
    if (delta.every((value) => Math.abs(value) < tolerance)) {
      converged = true;
      break;
    }
  }
  return { standardized: beta, converged };
}

/** Mann-Whitney AUC with tie-aware average ranks. */
export function binaryMetrics(
  actual: readonly number[],
  predicted: readonly number[],
  baseline?: readonly number[],
): BinaryMetrics {
  const pairs = actual
    .map((label, index) => ({ label, score: predicted[index] }))
    .filter((pair) => pair.label === 0 || pair.label === 1)
    .filter((pair) => Number.isFinite(pair.score));
  const count = pairs.length;
  const positives = pairs.filter((pair) => pair.label === 1).length;
  const negatives = count - positives;
  let auc: number | null = null;
  let ks: number | null = null;
  let gini: number | null = null;
  if (positives > 0 && negatives > 0) {
    const sorted = [...pairs].sort((a, b) => a.score - b.score);
    let rankSum = 0;
    for (let index = 0; index < sorted.length;) {
      let end = index + 1;
      while (end < sorted.length && sorted[end].score === sorted[index].score)
        end += 1;
      const averageRank = (index + 1 + end) / 2;
      for (let cursor = index; cursor < end; cursor += 1) {
        if (sorted[cursor].label === 1) rankSum += averageRank;
      }
      index = end;
    }
    auc =
      (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
    gini = 2 * auc - 1;
    let truePositives = 0;
    let falsePositives = 0;
    let maxDifference = 0;
    const descending = [...pairs].sort((a, b) => b.score - a.score);
    for (let index = 0; index < descending.length;) {
      let end = index + 1;
      while (
        end < descending.length &&
        descending[end].score === descending[index].score
      ) {
        end += 1;
      }
      for (let cursor = index; cursor < end; cursor += 1) {
        if (descending[cursor].label === 1) truePositives += 1;
        else falsePositives += 1;
      }
      maxDifference = Math.max(
        maxDifference,
        Math.abs(truePositives / positives - falsePositives / negatives),
      );
      index = end;
    }
    ks = maxDifference;
  }
  const psi =
    baseline && baseline.length > 1
      ? populationStabilityIndex(baseline, predicted)
      : null;
  return { count, positives, auc, ks, gini, psi };
}

/** Quantile-binned population stability index. */
export function populationStabilityIndex(
  expected: readonly number[],
  actual: readonly number[],
  bins = 10,
): number | null {
  if (expected.length === 0 || actual.length === 0) return null;
  const sorted = [...expected].sort((a, b) => a - b);
  const edges = Array.from({ length: Math.max(1, bins) }, (_, index) =>
    quantile(sorted, (index + 1) / (bins + 1)),
  ).filter((edge, index, all) => index === 0 || edge !== all[index - 1]);
  const countsFor = (values: readonly number[]) => {
    const counts = Array.from({ length: edges.length + 1 }, () => 0);
    for (const value of values) {
      const index = edges.findIndex((edge) => value <= edge);
      counts[index === -1 ? edges.length : index] += 1;
    }
    return counts;
  };
  const expectedCounts = countsFor(expected);
  const actualCounts = countsFor(actual);
  const epsilon = 1e-6;
  return expectedCounts.reduce((sum, expectedCount, index) => {
    const expectedShare = Math.max(epsilon, expectedCount / expected.length);
    const actualShare = Math.max(epsilon, actualCounts[index] / actual.length);
    return (
      sum +
      (actualShare - expectedShare) * Math.log(actualShare / expectedShare)
    );
  }, 0);
}

/** Convert probability to a monotone points score using base odds and PDO. */
export function score(
  probability: number,
  baseScore = 600,
  baseOdds = 50,
  pdo = 20,
): number {
  if (
    !Number.isFinite(probability) ||
    !Number.isFinite(baseScore) ||
    !Number.isFinite(baseOdds) ||
    !Number.isFinite(pdo)
  ) {
    throw new RangeError('score inputs must be finite');
  }
  if (baseOdds <= 0 || pdo <= 0)
    throw new RangeError('baseOdds and pdo must be positive');
  const bounded = Math.max(1e-12, Math.min(1 - 1e-12, probability));
  return (
    baseScore +
    (pdo / Math.LN2) * (Math.log(bounded / (1 - bounded)) - Math.log(baseOdds))
  );
}

function metricForSplit(
  rows: readonly WorkingRow[],
  probabilities: readonly number[],
  split: SplitName,
  baseline?: readonly number[],
): BinaryMetrics | null {
  const indices = rows
    .map((row, index) => ({ row, index }))
    .filter((item) => item.row.split === split);
  if (indices.length === 0) return null;
  return binaryMetrics(
    indices.map((item) => item.row.label),
    indices.map((item) => probabilities[item.index]),
    baseline,
  );
}

/** Build an explainable WOE scorecard with deterministic IRLS logistic regression. */
export function scorecardTransform(
  samples: readonly ScorecardSample[],
  featureNames: readonly (string | ScorecardFeatureSpec)[],
  labelName: string,
  config: ScorecardConfig = {},
): ScorecardModel {
  const specs = normalizeFeatures(featureNames);
  const options: ScorecardOptions = { ...config };
  const warnings: string[] = [];
  const valid = samples
    .map((sample, index) => ({
      sample,
      index,
      label: labelValue(sample[labelName]),
    }))
    .filter(
      (
        item,
      ): item is { sample: ScorecardSample; index: number; label: number } =>
        item.label !== undefined,
    );
  if (valid.length !== samples.length)
    warnings.push('部分样本标签不是 0/1，已剔除');
  if (valid.length < (options.minSamples ?? 20))
    warnings.push('有效样本不足 20 条，模型指标仅供方法验证');
  if (new Set(valid.map((item) => item.label)).size < 2)
    warnings.push('标签只有一类，逻辑回归不具区分度');

  const labels = valid.map((item) => item.label);
  const featureBins = specs.map((spec) =>
    buildFeatureBins(
      valid.map((item) => item.sample),
      labels,
      spec,
      options,
    ),
  );
  featureBins.forEach((feature) => warnings.push(...feature.warnings));
  const splits = splitLabels(labels, options);
  const rows: WorkingRow[] = valid.map((item, index) => ({
    sample: item.sample,
    label: item.label,
    sourceIndex: item.index,
    split: splits[index],
    woe: featureBins.map((feature) =>
      woeForValue(feature, item.sample[feature.feature]),
    ),
  }));
  const trainRows = rows.filter((row) => row.split === 'train');
  if (trainRows.length === 0 && rows.length > 0) {
    rows[0].split = 'train';
    warnings.push('训练集为空，已将首条样本纳入训练');
  }
  const activeTrainRows = rows.filter((row) => row.split === 'train');
  const l2 = Math.max(0, options.l2 ?? options.l2Regularization ?? 0.1);
  const fitted = fitLogistic(
    activeTrainRows,
    l2,
    Math.max(1, Math.floor(options.maxIterations ?? 100)),
    Math.max(1e-12, options.tolerance ?? 1e-8),
  );
  if (!fitted.converged)
    warnings.push('IRLS 未在设定迭代内收敛，请调整 L2 或迭代上限');
  const standardized = fitted.standardized;
  const width = featureBins.length;
  const means = Array.from({ length: width }, () => 0);
  const squares = Array.from({ length: width }, () => 0);
  for (const row of activeTrainRows) {
    row.woe.forEach((value, index) => {
      means[index] += value / Math.max(1, activeTrainRows.length);
      squares[index] += (value * value) / Math.max(1, activeTrainRows.length);
    });
  }
  const scales = squares.map((value, index) => {
    const variance = Math.max(0, value - means[index] ** 2);
    return variance > 1e-12 ? Math.sqrt(variance) : 1;
  });
  const coefficients: ScorecardCoefficient[] = featureBins.map(
    (feature, index) => ({
      feature: feature.feature,
      coefficient: standardized[index + 1] / scales[index],
      standardizedCoefficient: standardized[index + 1],
      mean: means[index],
      scale: scales[index],
    }),
  );
  const intercept =
    standardized[0] -
    coefficients.reduce((sum, item) => sum + item.coefficient * item.mean, 0);
  const baseScore = options.baseScore ?? 600;
  const baseOdds = options.baseOdds ?? 50;
  const pdo = options.pdo ?? 20;
  if (baseOdds <= 0 || pdo <= 0)
    throw new RangeError('baseOdds and pdo must be positive');
  const factor = pdo / Math.LN2;
  const scale: ScorecardScale = {
    baseScore,
    baseOdds,
    pdo,
    factor,
    offset: -factor * Math.log(baseOdds),
    method: 'logit',
  };
  const linearPredictors = rows.map(
    (row) =>
      intercept +
      row.woe.reduce(
        (sum, value, index) => sum + value * coefficients[index].coefficient,
        0,
      ),
  );
  const probabilities = linearPredictors.map(sigmoid);
  const trainProbabilities = rows
    .map((row, index) => ({ row, probability: probabilities[index] }))
    .filter((item) => item.row.split === 'train')
    .map((item) => item.probability);
  const trainMetric = metricForSplit(rows, probabilities, 'train');
  const metrics: ScorecardMetrics = {
    train: trainMetric ?? {
      count: 0,
      positives: 0,
      auc: null,
      ks: null,
      gini: null,
      psi: null,
    },
    test: metricForSplit(rows, probabilities, 'test', trainProbabilities),
    oot: metricForSplit(rows, probabilities, 'oot', trainProbabilities),
  };
  if (!metrics.test) warnings.push('测试集为空，无法计算测试指标');
  if (!metrics.oot) warnings.push('OOT 集为空，无法计算跨期指标');
  if (featureBins.some((feature) => feature.iv < 0.02))
    warnings.push('部分特征 IV 低于 0.02，建议复核区分度');

  const outputRows: ScorecardRow[] = rows.map((row, index) => ({
    index: row.sourceIndex,
    id:
      textValue(row.sample.id ?? row.sample.loanId ?? row.sample.sampleId) ??
      null,
    split: row.split,
    label: row.label,
    probability: probabilities[index],
    score:
      scale.baseScore + scale.factor * linearPredictors[index] + scale.offset,
    linearPredictor: linearPredictors[index],
    features: Object.fromEntries(
      featureBins.map((feature, featureIndex) => [
        feature.feature,
        row.woe[featureIndex],
      ]),
    ),
  }));
  return {
    bins: featureBins,
    coefficients,
    intercept,
    scale,
    metrics,
    rows: outputRows,
    warnings,
  };
}

export function buildScorecard(
  samples: readonly ScorecardSample[],
  features: readonly (string | ScorecardFeatureSpec)[],
  label: string,
  options: ScorecardOptions = {},
): ScorecardModel {
  return scorecardTransform(samples, features, label, options);
}

/** Score records with an existing scorecard; no credit decision is produced. */
export function scoreRecords(
  samples: readonly ScorecardSample[],
  model: ScorecardModel,
  features: readonly (string | ScorecardFeatureSpec)[],
): Array<{
  index: number;
  id: string | null;
  probability: number;
  score: number;
  features: Record<string, number>;
}> {
  const specs = normalizeFeatures(features);
  return samples.map((sample, index) => {
    const transformed = specs.map((spec) => {
      const feature = model.bins.find((item) => item.feature === spec.name);
      return feature ? woeForValue(feature, sample[spec.name]) : 0;
    });
    const linearPredictor =
      model.intercept +
      transformed.reduce(
        (sum, value, featureIndex) =>
          sum +
          value *
            (model.coefficients.find(
              (coefficient) => coefficient.feature === specs[featureIndex].name,
            )?.coefficient ?? 0),
        0,
      );
    const probability = sigmoid(linearPredictor);
    return {
      index,
      id: textValue(sample.id ?? sample.loanId ?? sample.sampleId) ?? null,
      probability,
      score:
        model.scale.baseScore +
        model.scale.factor * linearPredictor +
        model.scale.offset,
      features: Object.fromEntries(
        specs.map((spec, featureIndex) => [
          spec.name,
          transformed[featureIndex],
        ]),
      ),
    };
  });
}

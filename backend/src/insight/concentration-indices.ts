export type ConcentrationOptions = {
  topN?: number;
  atkinsonEpsilon?: number;
};

export type ConcentrationResult = {
  hhi: number;
  gini: number;
  theil: number;
  atkinson: number;
  shannon: number;
  effectiveNumber: number;
  hannahKay: number;
  cr1: number;
  cr5: number;
  bergerParker: number;
  topN: number[];
};

export type BootstrapConcentrationResult = {
  hhi: [number, number];
  gini: [number, number];
};

function normalizeValues(values: readonly number[]): number[] {
  return values.map((value) => {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError('exposures must be finite non-negative numbers');
    }
    return value;
  });
}

function percentile(sorted: readonly number[], probability: number): number {
  if (sorted.length === 0) return 0;
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function atkinsonIndex(values: readonly number[], epsilon: number): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (mean === 0) return 0;
  if (Math.abs(epsilon) < 1e-10) {
    const geometricMean = Math.exp(
      values.reduce((sum, value) => sum + Math.log(value), 0) / values.length,
    );
    return 1 - geometricMean / mean;
  }
  const poweredMean =
    values.reduce((sum, value) => sum + value ** (1 - epsilon), 0) /
    values.length;
  return 1 - poweredMean ** (1 / (1 - epsilon));
}

/** Calculate transparent concentration measures over non-negative exposures. */
export function concentrationIndices(
  input: readonly number[],
  options: ConcentrationOptions | number = {},
): ConcentrationResult {
  const values = normalizeValues(input);
  const config = typeof options === 'number' ? { topN: options } : options;
  const total = values.reduce((sum, value) => sum + value, 0);
  const count = values.length;
  const topCount = Math.max(0, Math.floor(config.topN ?? 10));
  const epsilon = config.atkinsonEpsilon ?? 0.5;

  if (total === 0 || count === 0) {
    return {
      hhi: 0,
      gini: 0,
      theil: 0,
      atkinson: 0,
      shannon: 0,
      effectiveNumber: 0,
      hannahKay: 0,
      cr1: 0,
      cr5: 0,
      bergerParker: 0,
      topN: Array.from({ length: Math.min(topCount, count) }, () => 0),
    };
  }

  const sorted = [...values].sort((a, b) => a - b);
  const descending = [...sorted].reverse();
  const shares = values.map((value) => value / total);
  const hhi = shares.reduce((sum, share) => sum + share * share, 0);
  const giniNumerator = sorted.reduce(
    (sum, value, index) => sum + (2 * (index + 1) - count - 1) * value,
    0,
  );
  const gini = giniNumerator / (count * total);
  const positive = values.filter((value) => value > 0);
  const theil =
    positive.reduce((sum, value) => {
      const share = value / total;
      return sum + share * Math.log(1 / share);
    }, 0) / positive.length;
  const shannon = positive.reduce((sum, value) => {
    const share = value / total;
    return sum - share * Math.log(share);
  }, 0);
  const topN = descending
    .slice(0, Math.min(topCount, count))
    .map(
      (_, index) =>
        descending.slice(0, index + 1).reduce((sum, value) => sum + value, 0) /
        total,
    );

  return {
    hhi,
    gini,
    theil,
    atkinson: positive.length === count ? atkinsonIndex(values, epsilon) : 1,
    shannon,
    effectiveNumber: hhi > 0 ? 1 / hhi : 0,
    hannahKay: hhi * count,
    cr1: topN[0] ?? 0,
    cr5: topN[4] ?? topN[topN.length - 1] ?? 0,
    bergerParker: descending[0] / total,
    topN,
  };
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic percentile bootstrap for HHI and Gini. */
export function bootstrapConcentration(
  input: readonly number[],
  samples = 500,
  seed = 42,
): BootstrapConcentrationResult {
  const values = normalizeValues(input);
  const sampleCount = Math.max(1, Math.floor(samples));
  if (values.length === 0 || values.every((value) => value === 0)) {
    return { hhi: [0, 0], gini: [0, 0] };
  }

  const random = mulberry32(seed);
  const hhiSamples: number[] = [];
  const giniSamples: number[] = [];
  for (let sample = 0; sample < sampleCount; sample += 1) {
    const resampled = Array.from(
      { length: values.length },
      () => values[Math.floor(random() * values.length)],
    );
    const result = concentrationIndices(resampled);
    hhiSamples.push(result.hhi);
    giniSamples.push(result.gini);
  }
  hhiSamples.sort((a, b) => a - b);
  giniSamples.sort((a, b) => a - b);
  return {
    hhi: [percentile(hhiSamples, 0.025), percentile(hhiSamples, 0.975)],
    gini: [percentile(giniSamples, 0.025), percentile(giniSamples, 0.975)],
  };
}

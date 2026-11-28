import {
  bootstrapConcentration,
  concentrationIndices,
} from './concentration-indices';

describe('concentrationIndices', () => {
  it('matches hand-calculated HHI and Gini', () => {
    const result = concentrationIndices([50, 30, 20]);
    expect(result.hhi).toBeCloseTo(0.38, 12);
    expect(result.effectiveNumber).toBeCloseTo(1 / 0.38, 12);
    expect(result.cr1).toBeCloseTo(0.5, 12);
    expect(result.cr5).toBeCloseTo(1, 12);
    expect(result.bergerParker).toBeCloseTo(0.5, 12);
    expect(concentrationIndices([1, 2, 3]).gini).toBeCloseTo(2 / 9, 12);
    expect(concentrationIndices([1, 1]).shannon).toBeCloseTo(Math.log(2), 12);
  });

  it('handles zero and empty exposures without NaN', () => {
    const result = concentrationIndices([0, 0, 0]);
    expect(result).toMatchObject({
      hhi: 0,
      gini: 0,
      theil: 0,
      shannon: 0,
      effectiveNumber: 0,
    });
    expect(concentrationIndices([]).topN).toEqual([]);
    expect(concentrationIndices([0, 10, 0]).gini).toBeCloseTo(2 / 3, 12);
  });

  it('returns deterministic bootstrap intervals', () => {
    const first = bootstrapConcentration([40, 30, 20, 10], 200, 7);
    const second = bootstrapConcentration([40, 30, 20, 10], 200, 7);
    expect(first).toEqual(second);
    expect(first.hhi[0]).toBeLessThanOrEqual(first.hhi[1]);
    expect(first.gini[0]).toBeLessThanOrEqual(first.gini[1]);
  });
});

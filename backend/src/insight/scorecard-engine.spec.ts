import {
  binaryMetrics,
  buildScorecard,
  score,
  scorecardTransform,
  scoreRecords,
} from './scorecard-engine';

describe('scorecard engine', () => {
  it('calculates perfect and random AUC/KS samples', () => {
    const perfect = binaryMetrics([0, 0, 1, 1], [0.1, 0.2, 0.8, 0.9]);
    expect(perfect.auc).toBe(1);
    expect(perfect.ks).toBe(1);
    expect(perfect.gini).toBe(1);
    const random = binaryMetrics([0, 0, 1, 1], [0.2, 0.8, 0.1, 0.9]);
    expect(random.auc).toBe(0.5);
  });

  it('builds explainable bins and monotone scores', () => {
    const samples = Array.from({ length: 240 }, (_, index) => {
      const x = (index % 60) / 10;
      const category = index % 3 === 0 ? 'A' : index % 3 === 1 ? 'B' : 'C';
      const label = x >= 3 ? 1 : 0;
      return { id: `s${index}`, x, category, label };
    });
    const model = scorecardTransform(samples, ['x', 'category'], 'label', {
      bins: 5,
      seed: 11,
      l2: 0.01,
    });
    expect(model.bins).toHaveLength(2);
    expect(model.bins[0].iv).toBeGreaterThan(0);
    expect(model.bins[0].bins.some((bin) => bin.woe !== 0)).toBe(true);
    expect(model.metrics.train.auc).toBeGreaterThan(0.95);
    expect(model.metrics.test?.auc).toBeGreaterThan(0.95);
    expect(model.metrics.oot?.auc).toBeGreaterThan(0.95);
    expect(Number.isFinite(model.metrics.test?.psi)).toBe(true);
    expect(Number.isFinite(model.metrics.oot?.psi)).toBe(true);
    expect(model.rows.every((row) => Number.isFinite(row.score))).toBe(true);
    expect(model.warnings.join(' ')).not.toMatch(/通过|拒绝|approve|reject/i);

    const scored = scoreRecords(
      [
        { x: 0, category: 'A' },
        { x: 4, category: 'B' },
        { x: 5.9, category: 'C' },
      ],
      model,
      ['x', 'category'],
    );
    expect(scored[0].score).toBeLessThanOrEqual(scored[1].score);
    expect(scored[1].score).toBeLessThanOrEqual(scored[2].score);
    expect(scored[0].score).toBeLessThan(scored[2].score);
    expect(score(0.1)).toBeLessThan(score(0.9));
  });

  it('returns warnings instead of a decision for insufficient samples', () => {
    const model = buildScorecard(
      [
        { x: 1, label: 0 },
        { x: 2, label: 1 },
      ],
      ['x'],
      'label',
    );
    expect(model.warnings.join(' ')).toContain('样本不足');
    expect(model.rows).toHaveLength(2);
  });
});

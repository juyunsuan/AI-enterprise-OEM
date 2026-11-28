import { frontierPoints, optimizePortfolio } from './portfolio-optimizer';

const expectedReturns = [0.08, 0.12, 0.1];
const covariances = [
  [0.04, 0.005, 0.002],
  [0.005, 0.09, 0.004],
  [0.002, 0.004, 0.0625],
];

function expectFeasible(
  weights: number[],
  bounds: Array<[number, number]> = [
    [0, 1],
    [0, 1],
    [0, 1],
  ],
) {
  expect(weights).toHaveLength(3);
  expect(weights.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 10);
  weights.forEach((weight, index) => {
    expect(weight).toBeGreaterThanOrEqual(bounds[index][0] - 1e-10);
    expect(weight).toBeLessThanOrEqual(bounds[index][1] + 1e-10);
  });
}

describe('portfolio-optimizer', () => {
  it.each([
    'equal',
    'inverseVolatility',
    'minVariance',
    'riskParity',
    'hrp',
    'monteCarlo',
  ] as const)('%s returns feasible weights and bounded turnover', (method) => {
    const result = optimizePortfolio({
      weights: [0.2, 0.3, 0.5],
      expectedReturns,
      covariances,
      method,
      bounds: [
        [0.1, 0.6],
        [0.1, 0.6],
        [0.1, 0.6],
      ],
      monteCarloSamples: 100,
      seed: 7,
    });
    expectFeasible(result.weights, [
      [0.1, 0.6],
      [0.1, 0.6],
      [0.1, 0.6],
    ]);
    expect(result.method).toBe(method);
    expect(result.expectedReturn).not.toBeNull();
    expect(result.expectedVolatility).not.toBeNull();
    expect(result.turnover).toBeGreaterThanOrEqual(0);
    expect(result.turnover).toBeLessThanOrEqual(1);
  });

  it('prefers lower volatility in inverse volatility and is reproducible for Monte Carlo', () => {
    const inverse = optimizePortfolio({
      weights: [1, 0, 0],
      expectedReturns,
      covariances,
      method: 'inverseVolatility',
    });
    expect(inverse.weights[0]).toBeGreaterThan(inverse.weights[1]);
    const run = () =>
      optimizePortfolio({
        weights: [1, 0, 0],
        expectedReturns,
        covariances,
        method: 'monteCarlo',
        seed: 42,
        monteCarloSamples: 250,
      });
    expect(run()).toEqual(run());
  });

  it('minimizes variance and produces feasible frontier points', () => {
    const result = optimizePortfolio({
      weights: [1, 0, 0],
      expectedReturns,
      covariances,
      method: 'minVariance',
    });
    const variance = result.weights.reduce(
      (sum, left, i) =>
        sum +
        result.weights.reduce(
          (inner, right, j) => inner + left * right * covariances[i][j],
          0,
        ),
      0,
    );
    const equalVariance =
      (1 / 9) * covariances.flat().reduce((sum, value) => sum + value, 0);
    expect(variance).toBeLessThan(equalVariance);
    const frontier = frontierPoints(
      expectedReturns,
      covariances,
      [
        [0, 0.8],
        [0, 0.8],
        [0, 0.8],
      ],
      8,
    );
    expect(frontier.length).toBeGreaterThan(1);
    expect(frontier.length).toBeLessThanOrEqual(8);
    frontier.forEach((point) =>
      expectFeasible(point.weights, [
        [0, 0.8],
        [0, 0.8],
        [0, 0.8],
      ]),
    );
  });

  it('rejects infeasible bounds and mismatched matrices', () => {
    expect(() =>
      optimizePortfolio({
        weights: [1, 0, 0],
        expectedReturns,
        covariances,
        method: 'equal',
        bounds: [
          [0.6, 1],
          [0.5, 1],
          [0, 1],
        ],
      }),
    ).toThrow();
    expect(() =>
      optimizePortfolio({
        weights: [1, 0],
        expectedReturns,
        covariances,
        method: 'equal',
      }),
    ).toThrow();
  });
});

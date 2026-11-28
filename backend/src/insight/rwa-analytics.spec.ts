import { confidenceWeightedMedian, rwaProfile } from './rwa-analytics';

describe('rwaProfile', () => {
  it('profiles multi-source valuation dispersion and settlement coverage', () => {
    const assets = [
      {
        chainId: 1,
        contract: '0xabc',
        tokenId: 1,
        recoveryStatus: '正常',
        referenceValue: 100,
        currency: 'USD',
      },
      {
        chainId: 1,
        contract: '0xabc',
        tokenId: 2,
        recoveryStatus: '追偿中',
        referenceValue: 50,
        currency: 'USD',
      },
    ];
    const valuations = [
      {
        chainId: 1,
        contract: '0xabc',
        tokenId: 1,
        source: 'a',
        value: 90,
        confidence: 1,
        valuedAt: '2026-01-01',
        cycle: 1,
      },
      {
        chainId: 1,
        contract: '0xabc',
        tokenId: 1,
        source: 'b',
        value: 100,
        confidence: 0.5,
        valuedAt: '2026-01-02',
        cycle: 1,
      },
      {
        chainId: 1,
        contract: '0xabc',
        tokenId: 1,
        source: 'c',
        value: 110,
        confidence: 0.2,
        valuedAt: '2026-01-03',
        cycle: 2,
      },
    ];
    const quotes = [
      {
        chainId: 1,
        contract: '0xabc',
        tokenId: 1,
        quoteId: 'q1',
        price: 105,
        timestamp: '2026-01-03T00:00:00Z',
        duration: 60,
        priceCap: 100,
      },
    ];
    const settlements = [
      {
        chainId: 1,
        contract: '0xabc',
        tokenId: 1,
        settlementId: 's1',
        price: 102,
        maxRepayment: 80,
        collateralValue: 100,
        status: 'settled',
      },
    ];
    const result = rwaProfile(
      assets,
      valuations,
      quotes,
      settlements,
      '2026-01-04T00:00:00Z',
    );
    const profile = result.valuations.find((item) =>
      item.assetKey.endsWith(':1'),
    );
    expect(profile?.median).toBe(100);
    expect(profile?.confidenceWeightedMedian).toBe(90);
    expect(profile?.dispersion).toBeCloseTo(Math.sqrt(200 / 3) / 100, 12);
    expect(profile?.relativeDispersion).toBeCloseTo(0.2, 12);
    expect(profile?.referenceDeviation).toBeCloseTo(1 / 15, 12);
    expect(profile?.stalenessDays).toBeCloseTo(1, 12);
    expect(result.quotes.capTriggered).toBe(1);
    expect(result.quotes.stale).toBe(1);
    expect(result.settlements.rows[0].collateralCoverage).toBeCloseTo(1.25, 12);
    expect(result.settlements.rows[0].ltv).toBeCloseTo(0.8, 12);
    expect(result.settlements.rows[0].tradeVsValuation).toBeCloseTo(
      102 / 90 - 1,
      12,
    );
    expect(result.recoveryStatusDistribution).toEqual([
      { status: '正常', count: 1, share: 0.5 },
      { status: '追偿中', count: 1, share: 0.5 },
    ]);
  });

  it('uses ordinary median when confidence weights are zero', () => {
    expect(confidenceWeightedMedian([1, 2, 9], [0, 0, 0])).toBe(2);
  });
});

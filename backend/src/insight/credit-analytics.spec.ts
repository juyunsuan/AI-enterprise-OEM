import {
  creditProfile,
  dpdBuckets,
  ecl,
  expertLgd,
  exposureDistribution,
  transitionMatrix,
  vintageDistribution,
} from './credit-analytics';

describe('credit analytics', () => {
  const loans = [
    {
      loanId: 'a',
      balance: 100,
      interestRate: 0.05,
      remainingDays: 100,
      dpd: 0,
      stage: 1,
      classification: '正常',
      collateralValue: 120,
      collateralType: '房产',
      industry: '制造',
      currency: 'CNY',
      allowance: 5,
      startDate: '2022-01-01',
    },
    {
      loanId: 'b',
      balance: 300,
      interestRate: 0.1,
      remainingDays: 300,
      dpd: 45,
      stage: 2,
      classification: '关注',
      collateralValue: 0,
      collateralType: '信用',
      industry: '制造',
      currency: 'CNY',
      allowance: 20,
      startDate: '2021-01-01',
    },
    {
      loanId: 'c',
      balance: 100,
      interestRate: 0.08,
      remainingDays: 200,
      dpd: 120,
      stage: 3,
      classification: '不良',
      industry: '零售',
      currency: 'CNY',
      startDate: '2020-01-01',
    },
  ];

  it('computes profile, distributions and expert LGD/ECL', () => {
    const profile = creditProfile(loans);
    expect(profile.totalBalance).toBe(500);
    expect(profile.weightedAverageRate).toBeCloseTo(
      (100 * 0.05 + 300 * 0.1 + 100 * 0.08) / 500,
      12,
    );
    expect(profile.nonPerformingRate).toBeCloseTo(0.2, 12);
    expect(profile.overdueRate).toBeCloseTo(0.8, 12);
    expect(profile.collateralCoverage).toBeCloseTo(0.24, 12);
    expect(
      dpdBuckets(loans).find((bucket) => bucket.bucket === 'DPD 31-60')
        ?.balance,
    ).toBe(300);
    expect(exposureDistribution(loans, 'industry')[0]).toMatchObject({
      key: '制造',
      balance: 400,
      share: 0.8,
    });
    expect(
      vintageDistribution(loans).find((row) => row.key === '2020')?.nplRate,
    ).toBe(1);
    expect(expertLgd(20, 100)).toBeCloseTo(0.8, 12);
    expect(expertLgd(20, 100, 0.1)).toBeCloseTo(1 - 20 / 1.1 / 100, 12);
    expect(ecl(0.1, 0.8, 100)).toBeCloseTo(8, 12);
  });

  it('aligns transitions by loanId rather than array position', () => {
    const previous = [
      { loanId: 'a', balance: 100, dpd: 0, currency: 'CNY' },
      { loanId: 'b', balance: 200, dpd: 90, currency: 'CNY' },
    ];
    const current = [
      { loanId: 'b', balance: 180, dpd: 0, currency: 'CNY' },
      { loanId: 'a', balance: 90, dpd: 60, currency: 'CNY' },
    ];
    const result = transitionMatrix(previous, current);
    expect(result.matched).toBe(2);
    expect(result.matrix.Current['DPD 31-60']).toBe(100);
    expect(result.matrix['DPD 61-90'].Current).toBe(200);
    expect(result.rates.Current['DPD 31-60']).toBe(1);
    expect(result.warnings).toHaveLength(0);
  });

  it('warns when snapshot currencies differ', () => {
    const result = transitionMatrix(
      [{ loanId: 'a', balance: 100, dpd: 0, currency: 'CNY' }],
      [{ loanId: 'a', balance: 100, dpd: 0, currency: 'USD' }],
    );
    expect(result.warnings.join(' ')).toContain('币种');
  });
});

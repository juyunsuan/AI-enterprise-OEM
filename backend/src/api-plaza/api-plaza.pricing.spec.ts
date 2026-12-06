import {
  computeApCost,
  costDrift,
  feeOf,
  isAccountingPending,
  ledgerPoints,
  median,
  parseDecimal,
} from './api-plaza.pricing';

function row(over: Record<string, unknown> = {}) {
  return {
    billingUnit: 'call',
    priceRmb: 0,
    minimumRmb: 0,
    costRmb: 0,
    costAwcoin: 0,
    ...over,
  };
}

describe('API 广场计价', () => {
  it('售价 × 汇率换算积分，4 位精度', () => {
    const cost = computeApCost(row({ priceRmb: 0.35, costRmb: 0.2 }), 10);
    expect(cost.rmb).toBe(0.35);
    expect(cost.points).toBe(3.5);
    expect(cost.costRmb).toBe(0.2);
    expect(cost.marginRmb).toBeCloseTo(0.15, 6);
  });

  it('微调用不因四舍五入变免费（兜到最小账本单元）', () => {
    expect(computeApCost(row({ priceRmb: 0.000001 }), 10).points).toBe(0.0001);
    expect(ledgerPoints(0)).toBe(0);
  });

  it('零售价就是零扣分，不做「最低 0.0001」的误伤', () => {
    expect(computeApCost(row({ priceRmb: 0 }), 10).points).toBe(0);
  });

  it('最低收费兜住单价，但不会把免费的行救活', () => {
    expect(
      computeApCost(row({ priceRmb: 0.01, minimumRmb: 0.05 }), 10).rmb,
    ).toBe(0.05);
    expect(computeApCost(row({ priceRmb: 0, minimumRmb: 0 }), 10).rmb).toBe(0);
  });

  it('负数与非法价格按 0 处理，不产生倒扣分', () => {
    const cost = computeApCost(row({ priceRmb: -5, costRmb: 'abc' }), 10);
    expect(cost.rmb).toBe(0);
    expect(cost.costRmb).toBe(0);
    expect(cost.points).toBe(0);
  });

  it('成本高于售价时毛利为负，如实输出不粉饰', () => {
    expect(
      computeApCost(row({ priceRmb: 0.1, costRmb: 0.4 }), 10).marginRmb,
    ).toBeCloseTo(-0.3, 6);
  });

  it('汇率为 0 或非法时不扣分也不报错（配置缺失由界面提示）', () => {
    expect(computeApCost(row({ priceRmb: 1 }), 0).points).toBe(0);
    expect(computeApCost(row({ priceRmb: 1 }), Number.NaN).points).toBe(0);
  });
});

describe('上游金额与结算态解析', () => {
  it('金额是精确十进制字符串，不走 JSON 数值', () => {
    expect(parseDecimal('0.000000420')).toBe(0.00000042);
    expect(parseDecimal('12')).toBe(12);
    expect(parseDecimal(null)).toBeNull();
    expect(parseDecimal('')).toBeNull();
    expect(parseDecimal('-1')).toBeNull();
    expect(parseDecimal('1e3')).toBeNull();
    expect(parseDecimal('01')).toBeNull();
  });

  it('从调用记录里取 fee 与 fee_state', () => {
    const fee = feeOf({
      data: {
        fee: { currency: 'CNY', amount: '0.05' },
        fee_state: 'settled',
        status: 'succeeded',
      },
    });
    expect(fee.amount).toBe(0.05);
    expect(fee.state).toBe('settled');
    expect(fee.status).toBe('succeeded');
  });

  it('认不出的结算态一律 unknown，绝不默认成「已结算」或「未扣费」', () => {
    expect(feeOf({ data: { fee_state: 'reserved!' } }).state).toBe('unknown');
    expect(feeOf(null).amount).toBeNull();
  });

  it('pending 响应头只在字面 pending 时为真', () => {
    expect(isAccountingPending('pending')).toBe(true);
    expect(isAccountingPending('PENDING')).toBe(true);
    expect(isAccountingPending('settled')).toBe(false);
    expect(isAccountingPending(null)).toBe(false);
  });
});

describe('成本漂移', () => {
  it('样本不足不报警', () => {
    expect(costDrift(0.5, 0.05, 3)).toBe(false);
  });

  it('偏差超过 20% 才提示校准', () => {
    expect(costDrift(0.5, 0.45, 10)).toBe(false);
    expect(costDrift(0.5, 0.3, 10)).toBe(true);
    expect(costDrift(0.5, 0, 10)).toBe(true);
  });

  it('真实成本为 0 时不报警（避免除零）', () => {
    expect(costDrift(0, 0.3, 10)).toBe(false);
  });

  it('中位数抗离群值', () => {
    expect(median([0.1, 0.1, 0.1, 9.9])).toBeCloseTo(0.1, 6);
    expect(median([1, 2, 3])).toBe(2);
    expect(median([])).toBe(0);
  });
});

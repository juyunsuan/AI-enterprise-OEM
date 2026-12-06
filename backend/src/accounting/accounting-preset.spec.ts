import {
  DEFAULT_AUX_ITEMS,
  SMALL_ENTERPRISE_SUBJECTS,
  isCashSubject,
  isDebitCategory,
  isProfitSubject,
} from './accounting-preset';

describe('accounting preset', () => {
  it('contains the core double-entry subjects used by reports and closing', () => {
    const codes = new Set(SMALL_ENTERPRISE_SUBJECTS.map((item) => item.code));
    for (const code of [
      '1001',
      '1002',
      '1122',
      '1601',
      '1602',
      '2202',
      '2211',
      '2221',
      '4103',
      '6001',
      '6401',
      '6602',
      '6801',
    ]) {
      expect(codes.has(code)).toBe(true);
    }
  });

  it('keeps subject codes unique', () => {
    const codes = SMALL_ENTERPRISE_SUBJECTS.map((item) => item.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('ships default auxiliary items for every required dimension', () => {
    const types = new Set(DEFAULT_AUX_ITEMS.map((item) => item.type));
    for (const type of [
      'DEPARTMENT',
      'PROJECT',
      'CUSTOMER',
      'SUPPLIER',
      'EMPLOYEE',
      'INVENTORY',
      'BANK_ACCOUNT',
    ]) {
      expect(types.has(type)).toBe(true);
    }
  });

  it('classifies cash, profit and debit-direction subjects for ledger queries', () => {
    expect(isCashSubject('1001')).toBe(true);
    expect(isCashSubject('1002')).toBe(true);
    expect(isCashSubject('6602')).toBe(false);
    expect(isProfitSubject('6001')).toBe(true);
    expect(isProfitSubject('1601')).toBe(false);
    expect(isDebitCategory('ASSET')).toBe(true);
    expect(isDebitCategory('LIABILITY')).toBe(false);
  });
});

/**
 * 财务记账 · 预设科目与辅助核算。
 * 科目口径按公开《小企业会计准则》常用科目整理，不复制参考项目的数据文件。
 * 各账套初始化时写入自己的科目行，后续可增删改停用。
 */

export type PresetSubject = {
  code: string;
  name: string;
  category: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'COST' | 'PROFIT';
  direction: 'DEBIT' | 'CREDIT';
  auxTypes?: string[];
};

export const SMALL_ENTERPRISE_SUBJECTS: PresetSubject[] = [
  { code: '1001', name: '库存现金', category: 'ASSET', direction: 'DEBIT' },
  {
    code: '1002',
    name: '银行存款',
    category: 'ASSET',
    direction: 'DEBIT',
    auxTypes: ['BANK_ACCOUNT'],
  },
  { code: '1012', name: '其他货币资金', category: 'ASSET', direction: 'DEBIT' },
  {
    code: '1122',
    name: '应收账款',
    category: 'ASSET',
    direction: 'DEBIT',
    auxTypes: ['CUSTOMER'],
  },
  {
    code: '1123',
    name: '预付账款',
    category: 'ASSET',
    direction: 'DEBIT',
    auxTypes: ['SUPPLIER'],
  },
  { code: '1221', name: '其他应收款', category: 'ASSET', direction: 'DEBIT' },
  {
    code: '1403',
    name: '原材料',
    category: 'ASSET',
    direction: 'DEBIT',
    auxTypes: ['INVENTORY'],
  },
  {
    code: '1405',
    name: '库存商品',
    category: 'ASSET',
    direction: 'DEBIT',
    auxTypes: ['INVENTORY'],
  },
  { code: '1601', name: '固定资产', category: 'ASSET', direction: 'DEBIT' },
  { code: '1602', name: '累计折旧', category: 'ASSET', direction: 'CREDIT' },
  { code: '1701', name: '无形资产', category: 'ASSET', direction: 'DEBIT' },
  { code: '1702', name: '累计摊销', category: 'ASSET', direction: 'CREDIT' },
  { code: '1801', name: '长期待摊费用', category: 'ASSET', direction: 'DEBIT' },
  {
    code: '2001',
    name: '短期借款',
    category: 'LIABILITY',
    direction: 'CREDIT',
  },
  {
    code: '2202',
    name: '应付账款',
    category: 'LIABILITY',
    direction: 'CREDIT',
    auxTypes: ['SUPPLIER'],
  },
  {
    code: '2203',
    name: '预收账款',
    category: 'LIABILITY',
    direction: 'CREDIT',
    auxTypes: ['CUSTOMER'],
  },
  {
    code: '2211',
    name: '应付职工薪酬',
    category: 'LIABILITY',
    direction: 'CREDIT',
  },
  {
    code: '2221',
    name: '应交税费',
    category: 'LIABILITY',
    direction: 'CREDIT',
  },
  {
    code: '2241',
    name: '其他应付款',
    category: 'LIABILITY',
    direction: 'CREDIT',
  },
  { code: '4001', name: '实收资本', category: 'EQUITY', direction: 'CREDIT' },
  { code: '4002', name: '资本公积', category: 'EQUITY', direction: 'CREDIT' },
  { code: '4101', name: '盈余公积', category: 'EQUITY', direction: 'CREDIT' },
  { code: '4103', name: '本年利润', category: 'EQUITY', direction: 'CREDIT' },
  { code: '4104', name: '利润分配', category: 'EQUITY', direction: 'CREDIT' },
  {
    code: '5001',
    name: '生产成本',
    category: 'COST',
    direction: 'DEBIT',
    auxTypes: ['PROJECT'],
  },
  {
    code: '5101',
    name: '制造费用',
    category: 'COST',
    direction: 'DEBIT',
    auxTypes: ['DEPARTMENT'],
  },
  {
    code: '6001',
    name: '主营业务收入',
    category: 'PROFIT',
    direction: 'CREDIT',
  },
  {
    code: '6051',
    name: '其他业务收入',
    category: 'PROFIT',
    direction: 'CREDIT',
  },
  { code: '6111', name: '投资收益', category: 'PROFIT', direction: 'CREDIT' },
  { code: '6301', name: '营业外收入', category: 'PROFIT', direction: 'CREDIT' },
  {
    code: '6401',
    name: '主营业务成本',
    category: 'PROFIT',
    direction: 'DEBIT',
    auxTypes: ['PROJECT'],
  },
  {
    code: '6402',
    name: '其他业务成本',
    category: 'PROFIT',
    direction: 'DEBIT',
  },
  { code: '6403', name: '税金及附加', category: 'PROFIT', direction: 'DEBIT' },
  {
    code: '6601',
    name: '销售费用',
    category: 'PROFIT',
    direction: 'DEBIT',
    auxTypes: ['DEPARTMENT'],
  },
  {
    code: '6602',
    name: '管理费用',
    category: 'PROFIT',
    direction: 'DEBIT',
    auxTypes: ['DEPARTMENT'],
  },
  { code: '6603', name: '财务费用', category: 'PROFIT', direction: 'DEBIT' },
  {
    code: '6701',
    name: '资产减值损失',
    category: 'PROFIT',
    direction: 'DEBIT',
  },
  { code: '6711', name: '营业外支出', category: 'PROFIT', direction: 'DEBIT' },
  { code: '6801', name: '所得税费用', category: 'PROFIT', direction: 'DEBIT' },
];

export const DEFAULT_AUX_ITEMS: {
  type: string;
  code: string;
  name: string;
}[] = [
  { type: 'DEPARTMENT', code: '01', name: '管理部门' },
  { type: 'PROJECT', code: '01', name: '默认项目' },
  { type: 'CUSTOMER', code: '01', name: '默认客户' },
  { type: 'SUPPLIER', code: '01', name: '默认供应商' },
  { type: 'EMPLOYEE', code: '01', name: '默认员工' },
  { type: 'INVENTORY', code: '01', name: '默认存货' },
  { type: 'BANK_ACCOUNT', code: '01', name: '基本户' },
];

/** 余额方向：资产/成本/费用类在借方；负债/权益/收入类在贷方。 */
export function isDebitCategory(category: string) {
  return category === 'ASSET' || category === 'COST';
}

/** 损益类科目（期末结转到本年利润）。 */
export function isProfitSubject(code: string) {
  return /^(6|5)/.test(code);
}

/** 现金/银行存款科目：出纳日记账与现金流量表取数范围。 */
export function isCashSubject(code: string) {
  return code === '1001' || code === '1002' || code === '1012';
}

import { z } from "zod";
import { pageQuerySchema, pageSchema } from "./pagination";

const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ code: z.number(), message: z.string(), data: data.nullable() });
const emptyQuery = z.object({});
const amount = z.number().min(0).max(1_000_000_000);
const accountSetQuery = z.object({
  accountSetId: z.coerce.number().int().positive(),
});
const accountSetPageQuery = pageQuerySchema.extend({
  accountSetId: z.coerce.number().int().positive(),
});

export const ACCOUNTING_SUBJECT_CATEGORIES = [
  "ASSET",
  "LIABILITY",
  "EQUITY",
  "COST",
  "PROFIT",
] as const;
export const ACCOUNTING_AUX_TYPES = [
  "DEPARTMENT",
  "PROJECT",
  "CUSTOMER",
  "SUPPLIER",
  "EMPLOYEE",
  "INVENTORY",
  "BANK_ACCOUNT",
] as const;
export const ACCOUNTING_AUX_LABELS: Record<string, string> = {
  DEPARTMENT: "部门",
  PROJECT: "项目",
  CUSTOMER: "客户",
  SUPPLIER: "供应商",
  EMPLOYEE: "员工",
  INVENTORY: "存货",
  BANK_ACCOUNT: "银行账户",
};
export const ACCOUNTING_CATEGORY_LABELS: Record<string, string> = {
  ASSET: "资产",
  LIABILITY: "负债",
  EQUITY: "所有者权益",
  COST: "成本",
  PROFIT: "损益",
};
export const ACCOUNTING_REPORT_TYPES = [
  "balance-sheet",
  "income-statement",
  "cash-flow",
  "expense-detail",
  "department-income",
  "project-income",
] as const;
export const ACCOUNTING_ARCHIVE_CATEGORIES = [
  "VOUCHER",
  "REPORT",
  "TAX",
  "ASSET",
  "PAYROLL",
  "CONTRACT",
  "OTHER",
] as const;
export const ACCOUNTING_ARCHIVE_LABELS: Record<string, string> = {
  VOUCHER: "凭证",
  REPORT: "报表",
  TAX: "申报",
  ASSET: "资产",
  PAYROLL: "工资",
  CONTRACT: "合同",
  OTHER: "其他",
};

export const accountingProfileSchema = z
  .object({
    accountSetId: z.number(),
    name: z.string(),
    enterpriseId: z.number(),
    providerUserId: z.string(),
    staffUserId: z.string(),
    status: z.string(),
    taxpayerType: z.string(),
    accountingStandard: z.string(),
    currency: z.string(),
    startPeriod: z.string(),
    lockedPeriod: z.string(),
    remark: z.string(),
    initialized: z.boolean(),
    openingConfirmed: z.boolean(),
    createdAt: z.string(),
  })
  .passthrough();

export const accountingSubjectSchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    code: z.string(),
    name: z.string(),
    category: z.string(),
    direction: z.string(),
    parentCode: z.string(),
    level: z.number(),
    isLeaf: z.boolean(),
    enabled: z.boolean(),
    auxTypes: z.array(z.string()),
    preset: z.boolean(),
    createdAt: z.string(),
  })
  .passthrough();

export const accountingAuxItemSchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    type: z.string(),
    code: z.string(),
    name: z.string(),
    enabled: z.boolean(),
    createdAt: z.string(),
  })
  .passthrough();

export const accountingOpeningBalanceSchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    period: z.string(),
    subjectCode: z.string(),
    subjectName: z.string(),
    auxKey: z.string(),
    debit: z.string(),
    credit: z.string(),
  })
  .passthrough();

export const accountingVoucherEntrySchema = z
  .object({
    id: z.number(),
    voucherId: z.number(),
    lineNo: z.number(),
    summary: z.string(),
    subjectCode: z.string(),
    subjectName: z.string(),
    debit: z.string(),
    credit: z.string(),
    aux: z.record(z.string(), z.string()),
    cashflowItem: z.string(),
  })
  .passthrough();

export const accountingVoucherSchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    voucherWord: z.string(),
    voucherNo: z.number(),
    period: z.string(),
    voucherDate: z.string(),
    summary: z.string(),
    attachmentCount: z.number(),
    status: z.string(),
    source: z.string(),
    sourceRef: z.string(),
    createdBy: z.string(),
    postedBy: z.string(),
    postedAt: z.union([z.null(), z.string()]),
    createdAt: z.string(),
    totalDebit: z.string(),
    totalCredit: z.string(),
    entries: z.array(accountingVoucherEntrySchema),
  })
  .passthrough();

export const accountingTrialBalanceRowSchema = z
  .object({
    code: z.string(),
    name: z.string(),
    category: z.string(),
    direction: z.string(),
    level: z.number(),
    isLeaf: z.boolean(),
    openingDebit: z.string(),
    openingCredit: z.string(),
    periodDebit: z.string(),
    periodCredit: z.string(),
    closingDebit: z.string(),
    closingCredit: z.string(),
  })
  .passthrough();

export const accountingGeneralLedgerRowSchema = z
  .object({
    period: z.string(),
    openingDebit: z.string(),
    openingCredit: z.string(),
    debit: z.string(),
    credit: z.string(),
    closingDebit: z.string(),
    closingCredit: z.string(),
  })
  .passthrough();

export const accountingSubsidiaryRowSchema = z
  .object({
    id: z.number(),
    voucherId: z.number(),
    voucherNo: z.number(),
    voucherWord: z.string(),
    voucherDate: z.string(),
    period: z.string(),
    summary: z.string(),
    subjectCode: z.string(),
    subjectName: z.string(),
    debit: z.string(),
    credit: z.string(),
    balance: z.string(),
    aux: z.record(z.string(), z.string()),
    cashflowItem: z.string(),
    status: z.string(),
  })
  .passthrough();

export const accountingVoucherSummaryRowSchema = z
  .object({
    period: z.string(),
    voucherWord: z.string(),
    count: z.number(),
    debit: z.string(),
    credit: z.string(),
  })
  .passthrough();

export const accountingReportSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    period: z.string(),
    columns: z.array(
      z.object({ key: z.string(), label: z.string(), align: z.string().optional() }),
    ),
    rows: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
    note: z.string(),
  })
  .passthrough();

export const accountingClosingPreviewSchema = z
  .object({
    accountSetId: z.number(),
    period: z.string(),
    closable: z.boolean(),
    blockers: z.array(z.string()),
    unposted: z.number(),
    revenue: z.string(),
    expense: z.string(),
    profit: z.string(),
    lines: z.array(
      z.object({
        subjectCode: z.string(),
        subjectName: z.string(),
        direction: z.string(),
        amount: z.string(),
      }),
    ),
  })
  .passthrough();

export const accountingCashJournalRowSchema = z
  .object({
    id: z.number(),
    voucherId: z.number(),
    voucherNo: z.number(),
    voucherWord: z.string(),
    voucherDate: z.string(),
    period: z.string(),
    summary: z.string(),
    subjectCode: z.string(),
    subjectName: z.string(),
    bankAccount: z.string(),
    debit: z.string(),
    credit: z.string(),
    balance: z.string(),
  })
  .passthrough();

export const accountingAssetSchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    code: z.string(),
    name: z.string(),
    category: z.string(),
    department: z.string(),
    originalValue: z.string(),
    salvageRate: z.string(),
    usefulLifeMonths: z.number(),
    startDate: z.string(),
    method: z.string(),
    accumulatedDepreciation: z.string(),
    netValue: z.string(),
    monthlyDepreciation: z.string(),
    status: z.string(),
    note: z.string(),
    createdAt: z.string(),
  })
  .passthrough();

export const accountingSalaryItemSchema = z
  .object({
    id: z.number(),
    employeeName: z.string(),
    department: z.string(),
    gross: z.string(),
    social: z.string(),
    housingFund: z.string(),
    iit: z.string(),
    net: z.string(),
    note: z.string(),
  })
  .passthrough();

export const accountingSalarySheetSchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    period: z.string(),
    status: z.string(),
    totalGross: z.string(),
    totalSocial: z.string(),
    totalIit: z.string(),
    totalNet: z.string(),
    voucherId: z.number(),
    items: z.array(accountingSalaryItemSchema),
  })
  .passthrough();

export const accountingBudgetSchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    year: z.number(),
    periodType: z.string(),
    period: z.string(),
    subjectCode: z.string(),
    subjectName: z.string(),
    department: z.string(),
    amount: z.string(),
    note: z.string(),
  })
  .passthrough();

export const accountingBudgetVarianceRowSchema = z
  .object({
    id: z.number(),
    year: z.number(),
    periodType: z.string(),
    period: z.string(),
    subjectCode: z.string(),
    subjectName: z.string(),
    department: z.string(),
    budget: z.string(),
    actual: z.string(),
    variance: z.string(),
    rate: z.string(),
  })
  .passthrough();

export const accountingArchiveSchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    category: z.string(),
    title: z.string(),
    period: z.string(),
    fileName: z.string(),
    fileUrl: z.string(),
    sizeBytes: z.number(),
    mime: z.string(),
    uploadedBy: z.string(),
    createdAt: z.string(),
  })
  .passthrough();

export const accountingInvoiceEntrySchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    direction: z.string(),
    invoiceNo: z.string(),
    invoiceType: z.string(),
    invoiceDate: z.string(),
    counterparty: z.string(),
    taxNo: z.string(),
    amount: z.string(),
    tax: z.string(),
    total: z.string(),
    status: z.string(),
    voucherId: z.number(),
    note: z.string(),
    createdAt: z.string(),
  })
  .passthrough();

export const accountingInvoiceSummarySchema = z
  .object({
    accountSetId: z.number(),
    period: z.string(),
    sales: z
      .object({
        count: z.number(),
        amount: z.string(),
        tax: z.string(),
        total: z.string(),
      })
      .passthrough(),
    purchase: z
      .object({
        count: z.number(),
        amount: z.string(),
        tax: z.string(),
        total: z.string(),
      })
      .passthrough(),
    entries: z.array(accountingInvoiceEntrySchema),
    salesRows: z.array(
      z
        .object({
          id: z.number(),
          reqNo: z.string(),
          invoiceType: z.string(),
          buyerName: z.string(),
          amount: z.string(),
          tax: z.string(),
          total: z.string(),
          status: z.string(),
          issuedAt: z.string(),
        })
        .passthrough(),
    ),
    risks: z.array(
      z.object({ level: z.string(), title: z.string(), detail: z.string() }),
    ),
  })
  .passthrough();

export const accountingAuditLogSchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    userId: z.string(),
    action: z.string(),
    targetType: z.string(),
    targetId: z.string(),
    detail: z.string(),
    createdAt: z.string(),
  })
  .passthrough();

export const accountingBankLineSchema = z
  .object({
    id: z.number(),
    accountSetId: z.number(),
    bankAccount: z.string(),
    date: z.string(),
    summary: z.string(),
    income: z.string(),
    expense: z.string(),
    balance: z.string(),
    status: z.string(),
    voucherId: z.number(),
    createdAt: z.string(),
  })
  .passthrough();

export const accountingAiSuggestionSchema = z
  .object({
    mode: z.string(),
    summary: z.string(),
    suggestions: z.array(z.string()),
    period: z.string(),
  })
  .passthrough();

export const accountingOverviewSchema = z
  .object({
    accountSetId: z.number(),
    period: z.string(),
    initialized: z.boolean(),
    openingConfirmed: z.boolean(),
    assets: z.string(),
    liabilities: z.string(),
    revenue: z.string(),
    profit: z.string(),
    cashBalance: z.string(),
    unpostedVouchers: z.number(),
    pendingClosing: z.boolean(),
    lockedPeriod: z.string(),
    recentVouchers: z.array(accountingVoucherSchema),
    cashTrend: z.array(
      z.object({ period: z.string(), income: z.string(), expense: z.string() }),
    ),
  })
  .passthrough();

const voucherEntryInputSchema = z.object({
  summary: z.string().optional(),
  subjectCode: z.string().min(1),
  debit: amount.optional(),
  credit: amount.optional(),
  aux: z.record(z.string(), z.string()).optional(),
  cashflowItem: z.string().optional(),
});

export const accountingEndpoints = {
  Accounting_overview: {
    method: "get" as const,
    path: "/enterprise/accounting/overview",
    params: z.object({}),
    query: accountSetQuery,
    body: z.undefined(),
    response: envelope(accountingOverviewSchema),
  },
  Accounting_profile: {
    method: "get" as const,
    path: "/enterprise/accounting/profile",
    params: z.object({}),
    query: accountSetQuery,
    body: z.undefined(),
    response: envelope(accountingProfileSchema),
  },
  Accounting_saveProfile: {
    method: "post" as const,
    path: "/enterprise/accounting/profile",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      taxpayerType: z.string().optional(),
      accountingStandard: z.string().optional(),
      currency: z.string().optional(),
      startPeriod: z.string().optional(),
      remark: z.string().optional(),
    }),
    response: envelope(accountingProfileSchema),
  },
  Accounting_subjects: {
    method: "get" as const,
    path: "/enterprise/accounting/subjects",
    params: z.object({}),
    query: accountSetQuery,
    body: z.undefined(),
    response: envelope(z.array(accountingSubjectSchema)),
  },
  Accounting_saveSubject: {
    method: "post" as const,
    path: "/enterprise/accounting/subjects/save",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      id: z.number().int().positive().optional(),
      accountSetId: z.number().int().positive(),
      code: z.string().min(1),
      name: z.string().min(1),
      category: z.enum(ACCOUNTING_SUBJECT_CATEGORIES),
      direction: z.enum(["DEBIT", "CREDIT"]),
      parentCode: z.string().optional(),
      isLeaf: z.boolean().optional(),
      enabled: z.boolean().optional(),
      auxTypes: z.array(z.enum(ACCOUNTING_AUX_TYPES)).optional(),
    }),
    response: envelope(accountingSubjectSchema),
  },
  Accounting_removeSubject: {
    method: "post" as const,
    path: "/enterprise/accounting/subjects/remove",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), id: z.number().int().positive() }),
    response: envelope(z.object({ id: z.number() })),
  },
  Accounting_initSubjects: {
    method: "post" as const,
    path: "/enterprise/accounting/subjects/init",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      standard: z.enum(["SMALL_ENTERPRISE", "ENTERPRISE"]).optional(),
      reset: z.boolean().optional(),
    }),
    response: envelope(z.object({ accountSetId: z.number(), created: z.number() })),
  },
  Accounting_auxItems: {
    method: "get" as const,
    path: "/enterprise/accounting/aux-items",
    params: z.object({}),
    query: accountSetQuery,
    body: z.undefined(),
    response: envelope(z.array(accountingAuxItemSchema)),
  },
  Accounting_saveAuxItem: {
    method: "post" as const,
    path: "/enterprise/accounting/aux-items/save",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      id: z.number().int().positive().optional(),
      accountSetId: z.number().int().positive(),
      type: z.enum(ACCOUNTING_AUX_TYPES),
      code: z.string().min(1),
      name: z.string().min(1),
      enabled: z.boolean().optional(),
    }),
    response: envelope(accountingAuxItemSchema),
  },
  Accounting_removeAuxItem: {
    method: "post" as const,
    path: "/enterprise/accounting/aux-items/remove",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), id: z.number().int().positive() }),
    response: envelope(z.object({ id: z.number() })),
  },
  Accounting_openings: {
    method: "get" as const,
    path: "/enterprise/accounting/openings",
    params: z.object({}),
    query: accountSetQuery.extend({ period: z.string().optional() }),
    body: z.undefined(),
    response: envelope(z.array(accountingOpeningBalanceSchema)),
  },
  Accounting_saveOpenings: {
    method: "post" as const,
    path: "/enterprise/accounting/openings",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      period: z.string().min(7),
      rows: z.array(
        z.object({
          subjectCode: z.string().min(1),
          auxKey: z.string().optional(),
          debit: amount.optional(),
          credit: amount.optional(),
        }),
      ),
    }),
    response: envelope(accountingProfileSchema),
  },
  Accounting_confirmOpenings: {
    method: "post" as const,
    path: "/enterprise/accounting/openings/confirm",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), period: z.string().min(7) }),
    response: envelope(accountingProfileSchema),
  },
  Accounting_vouchers: {
    method: "get" as const,
    path: "/enterprise/accounting/vouchers",
    params: z.object({}),
    query: accountSetPageQuery.extend({
      period: z.string().optional(),
      status: z.string().optional(),
      keyword: z.string().optional(),
    }),
    body: z.undefined(),
    response: envelope(pageSchema(accountingVoucherSchema)),
  },
  Accounting_voucher: {
    method: "get" as const,
    path: "/enterprise/accounting/vouchers/:id",
    params: z.object({ id: z.string() }),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(accountingVoucherSchema),
  },
  Accounting_saveVoucher: {
    method: "post" as const,
    path: "/enterprise/accounting/vouchers/save",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      id: z.number().int().positive().optional(),
      accountSetId: z.number().int().positive(),
      voucherWord: z.string().optional(),
      voucherDate: z.string().min(10),
      summary: z.string().optional(),
      attachmentCount: z.number().int().min(0).optional(),
      status: z.enum(["DRAFT", "POSTED"]).optional(),
      source: z.string().optional(),
      sourceRef: z.string().optional(),
      entries: z.array(voucherEntryInputSchema).min(2),
    }),
    response: envelope(accountingVoucherSchema),
  },
  Accounting_removeVoucher: {
    method: "post" as const,
    path: "/enterprise/accounting/vouchers/remove",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), id: z.number().int().positive() }),
    response: envelope(z.object({ id: z.number() })),
  },
  Accounting_postVoucher: {
    method: "post" as const,
    path: "/enterprise/accounting/vouchers/post",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), id: z.number().int().positive() }),
    response: envelope(accountingVoucherSchema),
  },
  Accounting_unpostVoucher: {
    method: "post" as const,
    path: "/enterprise/accounting/vouchers/unpost",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), id: z.number().int().positive() }),
    response: envelope(accountingVoucherSchema),
  },
  Accounting_importVouchers: {
    method: "post" as const,
    path: "/enterprise/accounting/vouchers/import",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      rows: z.array(
        z.object({
          voucherDate: z.string().min(10),
          voucherWord: z.string().optional(),
          summary: z.string().optional(),
          entries: z.array(voucherEntryInputSchema).min(2),
        }),
      ),
    }),
    response: envelope(z.object({ created: z.number(), errors: z.array(z.string()) })),
  },
  Accounting_trialBalance: {
    method: "get" as const,
    path: "/enterprise/accounting/ledger/trial-balance",
    params: z.object({}),
    query: accountSetQuery.extend({ period: z.string().min(7) }),
    body: z.undefined(),
    response: envelope(z.array(accountingTrialBalanceRowSchema)),
  },
  Accounting_generalLedger: {
    method: "get" as const,
    path: "/enterprise/accounting/ledger/general",
    params: z.object({}),
    query: accountSetQuery.extend({
      subjectCode: z.string().min(1),
      from: z.string().optional(),
      to: z.string().optional(),
    }),
    body: z.undefined(),
    response: envelope(
      z.object({
        subjectCode: z.string(),
        subjectName: z.string(),
        direction: z.string(),
        rows: z.array(accountingGeneralLedgerRowSchema),
      }),
    ),
  },
  Accounting_subsidiaryLedger: {
    method: "get" as const,
    path: "/enterprise/accounting/ledger/subsidiary",
    params: z.object({}),
    query: accountSetPageQuery.extend({
      subjectCode: z.string().min(1),
      from: z.string().optional(),
      to: z.string().optional(),
      auxKey: z.string().optional(),
    }),
    body: z.undefined(),
    response: envelope(
      z.object({
        subjectCode: z.string(),
        subjectName: z.string(),
        opening: z.string(),
        rows: z.array(accountingSubsidiaryRowSchema),
        total: z.number(),
      }),
    ),
  },
  Accounting_voucherSummary: {
    method: "get" as const,
    path: "/enterprise/accounting/ledger/voucher-summary",
    params: z.object({}),
    query: accountSetQuery.extend({ from: z.string().optional(), to: z.string().optional() }),
    body: z.undefined(),
    response: envelope(z.array(accountingVoucherSummaryRowSchema)),
  },
  Accounting_report: {
    method: "get" as const,
    path: "/enterprise/accounting/report",
    params: z.object({}),
    query: accountSetQuery.extend({
      type: z.enum(ACCOUNTING_REPORT_TYPES),
      period: z.string().min(7),
      scope: z.enum(["MONTH", "YEAR"]).optional(),
    }),
    body: z.undefined(),
    response: envelope(accountingReportSchema),
  },
  Accounting_closingPreview: {
    method: "get" as const,
    path: "/enterprise/accounting/closing/preview",
    params: z.object({}),
    query: accountSetQuery.extend({ period: z.string().min(7) }),
    body: z.undefined(),
    response: envelope(accountingClosingPreviewSchema),
  },
  Accounting_closePeriod: {
    method: "post" as const,
    path: "/enterprise/accounting/closing/close",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), period: z.string().min(7) }),
    response: envelope(accountingClosingPreviewSchema),
  },
  Accounting_unclosePeriod: {
    method: "post" as const,
    path: "/enterprise/accounting/closing/unclose",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), period: z.string().min(7) }),
    response: envelope(accountingClosingPreviewSchema),
  },
  Accounting_cashJournal: {
    method: "get" as const,
    path: "/enterprise/accounting/cash-journal",
    params: z.object({}),
    query: accountSetQuery.extend({
      period: z.string().optional(),
      bankAccount: z.string().optional(),
    }),
    body: z.undefined(),
    response: envelope(z.array(accountingCashJournalRowSchema)),
  },
  Accounting_transfer: {
    method: "post" as const,
    path: "/enterprise/accounting/transfer",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      date: z.string().min(10),
      fromSubjectCode: z.string().min(1),
      toSubjectCode: z.string().min(1),
      amount: z.number().positive(),
      summary: z.string().optional(),
    }),
    response: envelope(accountingVoucherSchema),
  },
  Accounting_assets: {
    method: "get" as const,
    path: "/enterprise/accounting/assets",
    params: z.object({}),
    query: accountSetPageQuery,
    body: z.undefined(),
    response: envelope(
      pageSchema(
        accountingAssetSchema.extend({
          monthlyDepreciation: z.string(),
          netValue: z.string(),
        }),
      ),
    ),
  },
  Accounting_saveAsset: {
    method: "post" as const,
    path: "/enterprise/accounting/assets/save",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      id: z.number().int().positive().optional(),
      accountSetId: z.number().int().positive(),
      code: z.string().min(1),
      name: z.string().min(1),
      category: z.string().optional(),
      department: z.string().optional(),
      originalValue: z.number().positive(),
      salvageRate: z.number().min(0).max(100).optional(),
      usefulLifeMonths: z.number().int().positive(),
      startDate: z.string().min(10),
      status: z.string().optional(),
      note: z.string().optional(),
    }),
    response: envelope(accountingAssetSchema),
  },
  Accounting_removeAsset: {
    method: "post" as const,
    path: "/enterprise/accounting/assets/remove",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), id: z.number().int().positive() }),
    response: envelope(z.object({ id: z.number() })),
  },
  Accounting_depreciate: {
    method: "post" as const,
    path: "/enterprise/accounting/assets/depreciate",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      period: z.string().min(7),
      expenseSubjectCode: z.string().optional(),
    }),
    response: envelope(
      z.object({ period: z.string(), count: z.number(), amount: z.string(), voucherId: z.number() }),
    ),
  },
  Accounting_salarySheets: {
    method: "get" as const,
    path: "/enterprise/accounting/salary/sheets",
    params: z.object({}),
    query: accountSetPageQuery,
    body: z.undefined(),
    response: envelope(
      pageSchema(
        accountingSalarySheetSchema.omit({ items: true }).extend({ itemCount: z.number() }),
      ),
    ),
  },
  Accounting_salarySheet: {
    method: "get" as const,
    path: "/enterprise/accounting/salary/sheet",
    params: z.object({}),
    query: accountSetQuery.extend({ period: z.string().min(7) }),
    body: z.undefined(),
    response: envelope(z.union([z.null(), accountingSalarySheetSchema])),
  },
  Accounting_saveSalarySheet: {
    method: "post" as const,
    path: "/enterprise/accounting/salary/sheet/save",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      period: z.string().min(7),
      items: z.array(
        z.object({
          employeeName: z.string().min(1),
          department: z.string().optional(),
          gross: z.number().min(0),
          social: z.number().min(0).optional(),
          housingFund: z.number().min(0).optional(),
          iit: z.number().min(0).optional(),
          net: z.number().min(0),
          note: z.string().optional(),
        }),
      ),
    }),
    response: envelope(accountingSalarySheetSchema),
  },
  Accounting_generateSalaryVoucher: {
    method: "post" as const,
    path: "/enterprise/accounting/salary/sheet/voucher",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      period: z.string().min(7),
      expenseSubjectCode: z.string().optional(),
    }),
    response: envelope(accountingVoucherSchema),
  },
  Accounting_budgets: {
    method: "get" as const,
    path: "/enterprise/accounting/budgets",
    params: z.object({}),
    query: accountSetQuery.extend({ year: z.coerce.number().int().optional() }),
    body: z.undefined(),
    response: envelope(z.array(accountingBudgetSchema)),
  },
  Accounting_saveBudget: {
    method: "post" as const,
    path: "/enterprise/accounting/budgets/save",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      id: z.number().int().positive().optional(),
      accountSetId: z.number().int().positive(),
      year: z.number().int(),
      periodType: z.enum(["YEAR", "MONTH"]),
      period: z.string(),
      subjectCode: z.string().min(1),
      department: z.string().optional(),
      amount: z.number().min(0),
      note: z.string().optional(),
    }),
    response: envelope(accountingBudgetSchema),
  },
  Accounting_removeBudget: {
    method: "post" as const,
    path: "/enterprise/accounting/budgets/remove",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), id: z.number().int().positive() }),
    response: envelope(z.object({ id: z.number() })),
  },
  Accounting_budgetVariance: {
    method: "get" as const,
    path: "/enterprise/accounting/budgets/variance",
    params: z.object({}),
    query: accountSetQuery.extend({ year: z.coerce.number().int() }),
    body: z.undefined(),
    response: envelope(z.array(accountingBudgetVarianceRowSchema)),
  },
  Accounting_archives: {
    method: "get" as const,
    path: "/enterprise/accounting/archives",
    params: z.object({}),
    query: accountSetPageQuery.extend({ category: z.string().optional() }),
    body: z.undefined(),
    response: envelope(pageSchema(accountingArchiveSchema)),
  },
  Accounting_uploadArchive: {
    method: "post" as const,
    path: "/enterprise/accounting/archives/upload",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      category: z.enum(ACCOUNTING_ARCHIVE_CATEGORIES),
      title: z.string().min(1),
      period: z.string().optional(),
      fileName: z.string().min(1),
      mime: z.string().optional(),
      base64: z.string().min(1),
    }),
    response: envelope(accountingArchiveSchema),
  },
  Accounting_removeArchive: {
    method: "post" as const,
    path: "/enterprise/accounting/archives/remove",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), id: z.number().int().positive() }),
    response: envelope(z.object({ id: z.number() })),
  },
  Accounting_invoiceSummary: {
    method: "get" as const,
    path: "/enterprise/accounting/invoices/summary",
    params: z.object({}),
    query: accountSetQuery.extend({ period: z.string().optional() }),
    body: z.undefined(),
    response: envelope(accountingInvoiceSummarySchema),
  },
  Accounting_saveInvoiceEntry: {
    method: "post" as const,
    path: "/enterprise/accounting/invoices/save",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      id: z.number().int().positive().optional(),
      accountSetId: z.number().int().positive(),
      direction: z.enum(["IN", "OUT"]),
      invoiceNo: z.string().optional(),
      invoiceType: z.string().optional(),
      invoiceDate: z.string().optional(),
      counterparty: z.string().optional(),
      taxNo: z.string().optional(),
      amount: z.number().min(0),
      tax: z.number().min(0).optional(),
      total: z.number().min(0).optional(),
      note: z.string().optional(),
    }),
    response: envelope(accountingInvoiceEntrySchema),
  },
  Accounting_removeInvoiceEntry: {
    method: "post" as const,
    path: "/enterprise/accounting/invoices/remove",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({ accountSetId: z.number().int().positive(), id: z.number().int().positive() }),
    response: envelope(z.object({ id: z.number() })),
  },
  Accounting_auditLogs: {
    method: "get" as const,
    path: "/enterprise/accounting/audit-logs",
    params: z.object({}),
    query: accountSetPageQuery,
    body: z.undefined(),
    response: envelope(pageSchema(accountingAuditLogSchema)),
  },
  Accounting_bankLines: {
    method: "get" as const,
    path: "/enterprise/accounting/bank-lines",
    params: z.object({}),
    query: accountSetQuery.extend({
      period: z.string().optional(),
      bankAccount: z.string().optional(),
    }),
    body: z.undefined(),
    response: envelope(z.array(accountingBankLineSchema)),
  },
  Accounting_importBankLines: {
    method: "post" as const,
    path: "/enterprise/accounting/bank-lines/import",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      bankAccount: z.string().optional(),
      rows: z.array(
        z.object({
          date: z.string().min(10),
          summary: z.string().optional(),
          income: amount.optional(),
          expense: amount.optional(),
          balance: amount.optional(),
        }),
      ),
    }),
    response: envelope(z.object({ created: z.number() })),
  },
  Accounting_matchBankLine: {
    method: "post" as const,
    path: "/enterprise/accounting/bank-lines/match",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      id: z.number().int().positive(),
      voucherId: z.number().int().positive().optional(),
    }),
    response: envelope(accountingBankLineSchema),
  },
  Accounting_aiSuggest: {
    method: "post" as const,
    path: "/enterprise/accounting/ai/suggest",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      accountSetId: z.number().int().positive(),
      period: z.string().optional(),
    }),
    response: envelope(accountingAiSuggestionSchema),
  },
};

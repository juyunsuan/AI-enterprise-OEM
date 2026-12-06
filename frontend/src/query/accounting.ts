"use client";
import { useBusinessQuery } from "./business";
import { accountingApi } from "@/api/accounting";

export function accountingPeriod() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function useAccountingOverview(accountSetId: number, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "overview",
    { accountSetId },
    (signal) => accountingApi.overview({ query: { accountSetId } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingProfile(accountSetId: number, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "profile",
    { accountSetId },
    (signal) => accountingApi.profile({ query: { accountSetId } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingSubjects(accountSetId: number, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "subjects",
    { accountSetId },
    (signal) => accountingApi.subjects({ query: { accountSetId } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingAuxItems(accountSetId: number, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "aux-items",
    { accountSetId },
    (signal) => accountingApi.auxItems({ query: { accountSetId } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingOpenings(accountSetId: number, period: string, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "openings",
    { accountSetId, period },
    (signal) => accountingApi.openings({ query: { accountSetId, period } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingVouchers(
  accountSetId: number,
  query: { period?: string; status?: string; keyword?: string; page: number; pageSize: number },
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "vouchers",
    { accountSetId, ...query },
    (signal) => accountingApi.vouchers({ query: { accountSetId, ...query } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingTrialBalance(accountSetId: number, period: string, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "trial-balance",
    { accountSetId, period },
    (signal) => accountingApi.trialBalance({ query: { accountSetId, period } }, { signal }),
    "all",
    enabled && accountSetId > 0 && Boolean(period),
  );
}

export function useAccountingGeneralLedger(
  accountSetId: number,
  query: { subjectCode: string; from?: string; to?: string },
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "general-ledger",
    { accountSetId, ...query },
    (signal) => accountingApi.generalLedger({ query: { accountSetId, ...query } }, { signal }),
    "all",
    enabled && accountSetId > 0 && Boolean(query.subjectCode),
  );
}

export function useAccountingSubsidiaryLedger(
  accountSetId: number,
  query: { subjectCode: string; page: number; pageSize: number; from?: string; to?: string; auxKey?: string },
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "subsidiary-ledger",
    { accountSetId, ...query },
    (signal) => accountingApi.subsidiaryLedger({ query: { accountSetId, ...query } }, { signal }),
    "all",
    enabled && accountSetId > 0 && Boolean(query.subjectCode),
  );
}

export function useAccountingVoucherSummary(
  accountSetId: number,
  query: { from?: string; to?: string },
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "voucher-summary",
    { accountSetId, ...query },
    (signal) => accountingApi.voucherSummary({ query: { accountSetId, ...query } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export type AccountingReportType =
  | "balance-sheet"
  | "income-statement"
  | "cash-flow"
  | "expense-detail"
  | "department-income"
  | "project-income";

export function useAccountingReport(
  accountSetId: number,
  query: { type: AccountingReportType; period: string; scope?: "MONTH" | "YEAR" },
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "report",
    { accountSetId, ...query },
    (signal) => accountingApi.report({ query: { accountSetId, ...query } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingClosingPreview(accountSetId: number, period: string, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "closing-preview",
    { accountSetId, period },
    (signal) => accountingApi.closingPreview({ query: { accountSetId, period } }, { signal }),
    "all",
    enabled && accountSetId > 0 && Boolean(period),
  );
}

export function useAccountingCashJournal(
  accountSetId: number,
  query: { period?: string; bankAccount?: string },
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "cash-journal",
    { accountSetId, ...query },
    (signal) => accountingApi.cashJournal({ query: { accountSetId, ...query } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingAssets(
  accountSetId: number,
  page: number,
  pageSize: number,
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "assets",
    { accountSetId, page, pageSize },
    (signal) => accountingApi.assets({ query: { accountSetId, page, pageSize } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingSalarySheets(
  accountSetId: number,
  page: number,
  pageSize: number,
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "salary-sheets",
    { accountSetId, page, pageSize },
    (signal) => accountingApi.salarySheets({ query: { accountSetId, page, pageSize } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingSalarySheet(accountSetId: number, period: string, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "salary-sheet",
    { accountSetId, period },
    (signal) => accountingApi.salarySheet({ query: { accountSetId, period } }, { signal }),
    "all",
    enabled && accountSetId > 0 && Boolean(period),
  );
}

export function useAccountingBudgets(accountSetId: number, year: number, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "budgets",
    { accountSetId, year },
    (signal) => accountingApi.budgets({ query: { accountSetId, year } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingBudgetVariance(accountSetId: number, year: number, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "budget-variance",
    { accountSetId, year },
    (signal) => accountingApi.budgetVariance({ query: { accountSetId, year } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingArchives(
  accountSetId: number,
  query: { page: number; pageSize: number; category?: string },
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "archives",
    { accountSetId, ...query },
    (signal) => accountingApi.archives({ query: { accountSetId, ...query } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingInvoiceSummary(accountSetId: number, period: string, enabled = true) {
  return useBusinessQuery(
    "accounting",
    "invoice-summary",
    { accountSetId, period },
    (signal) => accountingApi.invoiceSummary({ query: { accountSetId, period } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingAuditLogs(
  accountSetId: number,
  page: number,
  pageSize: number,
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "audit-logs",
    { accountSetId, page, pageSize },
    (signal) => accountingApi.auditLogs({ query: { accountSetId, page, pageSize } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}

export function useAccountingBankLines(
  accountSetId: number,
  query: { period?: string; bankAccount?: string },
  enabled = true,
) {
  return useBusinessQuery(
    "accounting",
    "bank-lines",
    { accountSetId, ...query },
    (signal) => accountingApi.bankLines({ query: { accountSetId, ...query } }, { signal }),
    "all",
    enabled && accountSetId > 0,
  );
}
import type { EndpointResponse } from "@enterprise/contracts";

export type AccountingOverview = NonNullable<EndpointResponse<"Accounting_overview">["data"]>;
export type AccountingProfile = NonNullable<EndpointResponse<"Accounting_profile">["data"]>;
export type AccountingSubject = NonNullable<EndpointResponse<"Accounting_subjects">["data"]>[number];
export type AccountingAuxItem = NonNullable<EndpointResponse<"Accounting_auxItems">["data"]>[number];
export type AccountingOpening = NonNullable<EndpointResponse<"Accounting_openings">["data"]>[number];
export type AccountingVoucher = NonNullable<EndpointResponse<"Accounting_vouchers">["data"]>["list"][number];
export type AccountingVoucherEntry = AccountingVoucher["entries"][number];
export type AccountingTrialRow = NonNullable<EndpointResponse<"Accounting_trialBalance">["data"]>[number];
export type AccountingReport = NonNullable<EndpointResponse<"Accounting_report">["data"]>;
export type AccountingAsset = NonNullable<EndpointResponse<"Accounting_assets">["data"]>["list"][number];
export type AccountingSalarySheet = NonNullable<EndpointResponse<"Accounting_salarySheet">["data"]>;
export type AccountingSalaryItem = AccountingSalarySheet["items"][number];
export type AccountingBudget = NonNullable<EndpointResponse<"Accounting_budgets">["data"]>[number];
export type AccountingBudgetVariance = NonNullable<EndpointResponse<"Accounting_budgetVariance">["data"]>[number];
export type AccountingArchive = NonNullable<EndpointResponse<"Accounting_archives">["data"]>["list"][number];
export type AccountingInvoiceSummary = NonNullable<EndpointResponse<"Accounting_invoiceSummary">["data"]>;
export type AccountingInvoiceEntry = AccountingInvoiceSummary["entries"][number];
export type AccountingBankLine = NonNullable<EndpointResponse<"Accounting_bankLines">["data"]>[number];
export type AccountingAiSuggestion = NonNullable<EndpointResponse<"Accounting_aiSuggest">["data"]>;
export type AccountingAuditLog = NonNullable<EndpointResponse<"Accounting_auditLogs">["data"]>["list"][number];

export const CATEGORY_LABELS: Record<string, string> = {
  ASSET: "资产",
  LIABILITY: "负债",
  EQUITY: "所有者权益",
  COST: "成本",
  PROFIT: "损益",
};

export const DIRECTION_LABELS: Record<string, string> = {
  DEBIT: "借",
  CREDIT: "贷",
};

export const AUX_LABELS: Record<string, string> = {
  DEPARTMENT: "部门",
  PROJECT: "项目",
  CUSTOMER: "客户",
  SUPPLIER: "供应商",
  EMPLOYEE: "员工",
  INVENTORY: "存货",
  BANK_ACCOUNT: "银行账户",
};

export const AUX_TYPES = Object.keys(AUX_LABELS);

export const ARCHIVE_LABELS: Record<string, string> = {
  VOUCHER: "凭证",
  REPORT: "报表",
  TAX: "申报",
  ASSET: "资产",
  PAYROLL: "工资",
  CONTRACT: "合同",
  OTHER: "其他",
};

export const REPORT_LABELS: Record<string, string> = {
  "balance-sheet": "资产负债表",
  "income-statement": "利润表",
  "cash-flow": "现金流量表",
  "expense-detail": "费用明细表",
  "department-income": "部门利润表",
  "project-income": "项目利润表",
};

export const STATUS_LABELS: Record<string, string> = {
  DRAFT: "草稿",
  POSTED: "已过账",
  OPEN: "未结账",
  CLOSED: "已结账",
  IN_USE: "使用中",
  DISPOSED: "已处置",
  CONFIRMED: "已确认",
  UNPOSTED: "未入账",
  MATCHED: "已匹配",
  UNMATCHED: "未匹配",
};

export function accountingPeriod() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function periodOptions(count = 24) {
  const now = new Date();
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - index, 1);
    const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    return { value, label: value };
  });
}

export function todayString() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function subjectLabel(subject: { code: string; name: string }) {
  return `${subject.code} ${subject.name}`;
}

export function amountText(value: string | number | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed.toFixed(2) : "0.00";
}

export function exportCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const csv =
    "\uFEFF" +
    [headers, ...rows]
      .map((row) =>
        row
          .map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`)
          .join(","),
      )
      .join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function readFileAsBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.onload = () => {
      const text = String(reader.result || "");
      const index = text.indexOf(",");
      resolve(index >= 0 ? text.slice(index + 1) : text);
    };
    reader.readAsDataURL(file);
  });
}

/** 个税：5000 起征 + 七级超额累进（简化口径，不含专项附加扣除）。 */
export function calcIndividualTax(monthlyTaxable: number) {
  const taxable = Math.max(0, monthlyTaxable);
  const brackets: { limit: number; rate: number; deduct: number }[] = [
    { limit: 3000, rate: 0.03, deduct: 0 },
    { limit: 12000, rate: 0.1, deduct: 210 },
    { limit: 25000, rate: 0.2, deduct: 1410 },
    { limit: 35000, rate: 0.25, deduct: 2660 },
    { limit: 55000, rate: 0.3, deduct: 4410 },
    { limit: 80000, rate: 0.35, deduct: 7160 },
    { limit: Infinity, rate: 0.45, deduct: 15160 },
  ];
  const bracket = brackets.find((item) => taxable <= item.limit) || brackets[brackets.length - 1];
  return Math.max(0, taxable * bracket.rate - bracket.deduct);
}
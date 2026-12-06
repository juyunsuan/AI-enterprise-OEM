import { endpoints } from "@enterprise/contracts";
import { endpoint } from "./endpoint";

export const accountingApi = {
  overview: endpoint(endpoints.Accounting_overview),
  profile: endpoint(endpoints.Accounting_profile),
  saveProfile: endpoint(endpoints.Accounting_saveProfile),

  subjects: endpoint(endpoints.Accounting_subjects),
  saveSubject: endpoint(endpoints.Accounting_saveSubject),
  removeSubject: endpoint(endpoints.Accounting_removeSubject),
  initSubjects: endpoint(endpoints.Accounting_initSubjects),

  auxItems: endpoint(endpoints.Accounting_auxItems),
  saveAuxItem: endpoint(endpoints.Accounting_saveAuxItem),
  removeAuxItem: endpoint(endpoints.Accounting_removeAuxItem),

  openings: endpoint(endpoints.Accounting_openings),
  saveOpenings: endpoint(endpoints.Accounting_saveOpenings),
  confirmOpenings: endpoint(endpoints.Accounting_confirmOpenings),

  vouchers: endpoint(endpoints.Accounting_vouchers),
  voucher: endpoint(endpoints.Accounting_voucher),
  saveVoucher: endpoint(endpoints.Accounting_saveVoucher),
  removeVoucher: endpoint(endpoints.Accounting_removeVoucher),
  postVoucher: endpoint(endpoints.Accounting_postVoucher),
  unpostVoucher: endpoint(endpoints.Accounting_unpostVoucher),
  importVouchers: endpoint(endpoints.Accounting_importVouchers),

  trialBalance: endpoint(endpoints.Accounting_trialBalance),
  generalLedger: endpoint(endpoints.Accounting_generalLedger),
  subsidiaryLedger: endpoint(endpoints.Accounting_subsidiaryLedger),
  voucherSummary: endpoint(endpoints.Accounting_voucherSummary),

  report: endpoint(endpoints.Accounting_report),
  closingPreview: endpoint(endpoints.Accounting_closingPreview),
  closePeriod: endpoint(endpoints.Accounting_closePeriod),
  unclosePeriod: endpoint(endpoints.Accounting_unclosePeriod),

  cashJournal: endpoint(endpoints.Accounting_cashJournal),
  transfer: endpoint(endpoints.Accounting_transfer),

  assets: endpoint(endpoints.Accounting_assets),
  saveAsset: endpoint(endpoints.Accounting_saveAsset),
  removeAsset: endpoint(endpoints.Accounting_removeAsset),
  depreciate: endpoint(endpoints.Accounting_depreciate),

  salarySheets: endpoint(endpoints.Accounting_salarySheets),
  salarySheet: endpoint(endpoints.Accounting_salarySheet),
  saveSalarySheet: endpoint(endpoints.Accounting_saveSalarySheet),
  generateSalaryVoucher: endpoint(endpoints.Accounting_generateSalaryVoucher),

  budgets: endpoint(endpoints.Accounting_budgets),
  saveBudget: endpoint(endpoints.Accounting_saveBudget),
  removeBudget: endpoint(endpoints.Accounting_removeBudget),
  budgetVariance: endpoint(endpoints.Accounting_budgetVariance),

  archives: endpoint(endpoints.Accounting_archives),
  uploadArchive: endpoint(endpoints.Accounting_uploadArchive),
  removeArchive: endpoint(endpoints.Accounting_removeArchive),

  invoiceSummary: endpoint(endpoints.Accounting_invoiceSummary),
  saveInvoiceEntry: endpoint(endpoints.Accounting_saveInvoiceEntry),
  removeInvoiceEntry: endpoint(endpoints.Accounting_removeInvoiceEntry),

  auditLogs: endpoint(endpoints.Accounting_auditLogs),
  bankLines: endpoint(endpoints.Accounting_bankLines),
  importBankLines: endpoint(endpoints.Accounting_importBankLines),
  matchBankLine: endpoint(endpoints.Accounting_matchBankLine),
  aiSuggest: endpoint(endpoints.Accounting_aiSuggest),
};
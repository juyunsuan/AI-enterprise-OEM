import type { CurrentUser } from '../auth/current-user';
import type { AccountingService } from './accounting.service';

type Row = Record<string, unknown>;

/** 财务记账控制器：方法名与契约 `Accounting_*` 后缀一一对应。 */
export class AccountingController {
  constructor(private readonly service: AccountingService) {}

  overview(user: CurrentUser, query: { accountSetId: number }) {
    return this.service.overview(user, query);
  }

  profile(user: CurrentUser, query: { accountSetId: number }) {
    return this.service.profile(user, query);
  }

  saveProfile(user: CurrentUser, body: Row) {
    return this.service.saveProfile(user, body);
  }

  subjects(user: CurrentUser, query: { accountSetId: number }) {
    return this.service.subjects(user, query);
  }

  saveSubject(user: CurrentUser, body: Row) {
    return this.service.saveSubject(user, body);
  }

  removeSubject(user: CurrentUser, body: Row) {
    return this.service.removeSubject(user, body);
  }

  initSubjects(user: CurrentUser, body: Row) {
    return this.service.initSubjects(user, body);
  }

  auxItems(user: CurrentUser, query: { accountSetId: number }) {
    return this.service.auxItems(user, query);
  }

  saveAuxItem(user: CurrentUser, body: Row) {
    return this.service.saveAuxItem(user, body);
  }

  removeAuxItem(user: CurrentUser, body: Row) {
    return this.service.removeAuxItem(user, body);
  }

  openings(
    user: CurrentUser,
    query: { accountSetId: number; period?: string },
  ) {
    return this.service.openings(user, query);
  }

  saveOpenings(user: CurrentUser, body: Row) {
    return this.service.saveOpenings(user, body);
  }

  confirmOpenings(user: CurrentUser, body: Row) {
    return this.service.confirmOpenings(user, body);
  }

  vouchers(
    user: CurrentUser,
    query: {
      accountSetId: number;
      page: number;
      pageSize: number;
      period?: string;
      status?: string;
      keyword?: string;
    },
  ) {
    return this.service.vouchers(user, query);
  }

  voucher(user: CurrentUser, id: string) {
    return this.service.voucher(user, id);
  }

  saveVoucher(user: CurrentUser, body: Row) {
    return this.service.saveVoucher(user, body);
  }

  removeVoucher(user: CurrentUser, body: Row) {
    return this.service.removeVoucher(user, body);
  }

  postVoucher(user: CurrentUser, body: Row) {
    return this.service.postVoucher(user, body);
  }

  unpostVoucher(user: CurrentUser, body: Row) {
    return this.service.unpostVoucher(user, body);
  }

  importVouchers(user: CurrentUser, body: Row) {
    return this.service.importVouchers(user, body);
  }

  trialBalance(
    user: CurrentUser,
    query: { accountSetId: number; period: string },
  ) {
    return this.service.trialBalance(user, query);
  }

  generalLedger(
    user: CurrentUser,
    query: {
      accountSetId: number;
      subjectCode: string;
      from?: string;
      to?: string;
    },
  ) {
    return this.service.generalLedger(user, query);
  }

  subsidiaryLedger(
    user: CurrentUser,
    query: {
      accountSetId: number;
      subjectCode: string;
      page: number;
      pageSize: number;
      from?: string;
      to?: string;
      auxKey?: string;
    },
  ) {
    return this.service.subsidiaryLedger(user, query);
  }

  voucherSummary(
    user: CurrentUser,
    query: { accountSetId: number; from?: string; to?: string },
  ) {
    return this.service.voucherSummary(user, query);
  }

  report(
    user: CurrentUser,
    query: {
      accountSetId: number;
      type: string;
      period: string;
      scope?: string;
    },
  ) {
    return this.service.report(user, query);
  }

  closingPreview(
    user: CurrentUser,
    query: { accountSetId: number; period: string },
  ) {
    return this.service.closingPreview(user, query);
  }

  closePeriod(user: CurrentUser, body: Row) {
    return this.service.closePeriod(user, body);
  }

  unclosePeriod(user: CurrentUser, body: Row) {
    return this.service.unclosePeriod(user, body);
  }

  cashJournal(
    user: CurrentUser,
    query: { accountSetId: number; period?: string; bankAccount?: string },
  ) {
    return this.service.cashJournal(user, query);
  }

  transfer(user: CurrentUser, body: Row) {
    return this.service.transfer(user, body);
  }

  assets(
    user: CurrentUser,
    query: { accountSetId: number; page: number; pageSize: number },
  ) {
    return this.service.assets(user, query);
  }

  saveAsset(user: CurrentUser, body: Row) {
    return this.service.saveAsset(user, body);
  }

  removeAsset(user: CurrentUser, body: Row) {
    return this.service.removeAsset(user, body);
  }

  depreciate(user: CurrentUser, body: Row) {
    return this.service.depreciate(user, body);
  }

  salarySheets(
    user: CurrentUser,
    query: { accountSetId: number; page: number; pageSize: number },
  ) {
    return this.service.salarySheets(user, query);
  }

  salarySheet(
    user: CurrentUser,
    query: { accountSetId: number; period: string },
  ) {
    return this.service.salarySheet(user, query);
  }

  saveSalarySheet(user: CurrentUser, body: Row) {
    return this.service.saveSalarySheet(user, body);
  }

  generateSalaryVoucher(user: CurrentUser, body: Row) {
    return this.service.generateSalaryVoucher(user, body);
  }

  budgets(user: CurrentUser, query: { accountSetId: number; year?: number }) {
    return this.service.budgets(user, query);
  }

  saveBudget(user: CurrentUser, body: Row) {
    return this.service.saveBudget(user, body);
  }

  removeBudget(user: CurrentUser, body: Row) {
    return this.service.removeBudget(user, body);
  }

  budgetVariance(
    user: CurrentUser,
    query: { accountSetId: number; year: number },
  ) {
    return this.service.budgetVariance(user, query);
  }

  archives(
    user: CurrentUser,
    query: {
      accountSetId: number;
      page: number;
      pageSize: number;
      category?: string;
    },
  ) {
    return this.service.archives(user, query);
  }

  uploadArchive(user: CurrentUser, body: Row) {
    return this.service.uploadArchive(user, body);
  }

  removeArchive(user: CurrentUser, body: Row) {
    return this.service.removeArchive(user, body);
  }

  invoiceSummary(
    user: CurrentUser,
    query: { accountSetId: number; period?: string },
  ) {
    return this.service.invoiceSummary(user, query);
  }

  saveInvoiceEntry(user: CurrentUser, body: Row) {
    return this.service.saveInvoiceEntry(user, body);
  }

  removeInvoiceEntry(user: CurrentUser, body: Row) {
    return this.service.removeInvoiceEntry(user, body);
  }

  auditLogs(
    user: CurrentUser,
    query: { accountSetId: number; page: number; pageSize: number },
  ) {
    return this.service.auditLogs(user, query);
  }

  bankLines(
    user: CurrentUser,
    query: { accountSetId: number; period?: string; bankAccount?: string },
  ) {
    return this.service.bankLines(user, query);
  }

  importBankLines(user: CurrentUser, body: Row) {
    return this.service.importBankLines(user, body);
  }

  matchBankLine(user: CurrentUser, body: Row) {
    return this.service.matchBankLine(user, body);
  }

  aiSuggest(user: CurrentUser, body: Row) {
    return this.service.aiSuggest(user, body);
  }
}

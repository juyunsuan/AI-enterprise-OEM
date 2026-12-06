<!-- 自动生成，请勿手改。源：packages/contracts/src；命令：pnpm api:index -->

# 业务域：accounting（`accounting`）

> 自动派生摘要。完整 schema 在 `docs/api/openapi.json` 按 path 查找；不要整份加载。

| 操作 ID | 方法 | 路径 | 动作 | 读写 | 通道 | 路径参数 | 查询 | 请求体 | 响应 |
|---|---|---|---|---|---|---|---|---|---|
| `Accounting_aiSuggest` | POST | `/enterprise/accounting/ai/suggest` | AI建议 | 写 | session(会话) |  |  | accountSetId, period | data |
| `Accounting_archives` | GET | `/enterprise/accounting/archives` | 归档 | 读 | session(会话) |  | page, pageSize, accountSetId, category |  | data |
| `Accounting_removeArchive` | POST | `/enterprise/accounting/archives/remove` | 删除归档 | 写 | session(会话) |  |  | accountSetId, id | data |
| `Accounting_uploadArchive` | POST | `/enterprise/accounting/archives/upload` | 上传归档 | 写 | session(会话) |  |  | accountSetId, category, title, period, fileName, mime, base64 | data |
| `Accounting_assets` | GET | `/enterprise/accounting/assets` | 资产 | 读 | session(会话) |  | page, pageSize, accountSetId |  | data |
| `Accounting_depreciate` | POST | `/enterprise/accounting/assets/depreciate` | DEPRECIATE | 写 | session(会话) |  |  | accountSetId, period, expenseSubjectCode | data |
| `Accounting_removeAsset` | POST | `/enterprise/accounting/assets/remove` | 删除资产 | 写 | session(会话) |  |  | accountSetId, id | data |
| `Accounting_saveAsset` | POST | `/enterprise/accounting/assets/save` | 保存资产 | 写 | session(会话) |  |  | id, accountSetId, code, name, category, department, originalValue, salvageRate, usefulLifeMonths, startDate, status, note | data |
| `Accounting_auditLogs` | GET | `/enterprise/accounting/audit-logs` | 审核日志 | 读 | session(会话) |  | page, pageSize, accountSetId |  | data |
| `Accounting_auxItems` | GET | `/enterprise/accounting/aux-items` | AUX明细 | 读 | session(会话) |  | accountSetId |  | data |
| `Accounting_removeAuxItem` | POST | `/enterprise/accounting/aux-items/remove` | 删除AUX明细 | 写 | session(会话) |  |  | accountSetId, id | data |
| `Accounting_saveAuxItem` | POST | `/enterprise/accounting/aux-items/save` | 保存AUX明细 | 写 | session(会话) |  |  | id, accountSetId, type, code, name, enabled | data |
| `Accounting_bankLines` | GET | `/enterprise/accounting/bank-lines` | BANKLINES | 读 | session(会话) |  | accountSetId, period, bankAccount |  | data |
| `Accounting_importBankLines` | POST | `/enterprise/accounting/bank-lines/import` | 导入BANKLINES | 写 | session(会话) |  |  | accountSetId, bankAccount, rows | data |
| `Accounting_matchBankLine` | POST | `/enterprise/accounting/bank-lines/match` | 匹配BANKLINE | 写 | session(会话) |  |  | accountSetId, id, voucherId | data |
| `Accounting_budgets` | GET | `/enterprise/accounting/budgets` | BUDGETS | 读 | session(会话) |  | accountSetId, year |  | data |
| `Accounting_removeBudget` | POST | `/enterprise/accounting/budgets/remove` | 删除BUDGET | 写 | session(会话) |  |  | accountSetId, id | data |
| `Accounting_saveBudget` | POST | `/enterprise/accounting/budgets/save` | 保存BUDGET | 写 | session(会话) |  |  | id, accountSetId, year, periodType, period, subjectCode, department, amount, note | data |
| `Accounting_budgetVariance` | GET | `/enterprise/accounting/budgets/variance` | BUDGETVARIANCE | 读 | session(会话) |  | accountSetId, year |  | data |
| `Accounting_cashJournal` | GET | `/enterprise/accounting/cash-journal` | CASHJOURNAL | 读 | session(会话) |  | accountSetId, period, bankAccount |  | data |
| `Accounting_closePeriod` | POST | `/enterprise/accounting/closing/close` | 关闭PERIOD | 写 | session(会话) |  |  | accountSetId, period | data |
| `Accounting_closingPreview` | GET | `/enterprise/accounting/closing/preview` | 预览CLOSING | 读 | session(会话) |  | accountSetId, period |  | data |
| `Accounting_unclosePeriod` | POST | `/enterprise/accounting/closing/unclose` | UNCLOSEPERIOD | 写 | session(会话) |  |  | accountSetId, period | data |
| `Accounting_removeInvoiceEntry` | POST | `/enterprise/accounting/invoices/remove` | 删除开票ENTRY | 写 | session(会话) |  |  | accountSetId, id | data |
| `Accounting_saveInvoiceEntry` | POST | `/enterprise/accounting/invoices/save` | 保存开票ENTRY | 写 | session(会话) |  |  | id, accountSetId, direction, invoiceNo, invoiceType, invoiceDate, counterparty, taxNo, amount, tax, total, note | data |
| `Accounting_invoiceSummary` | GET | `/enterprise/accounting/invoices/summary` | 开票摘要 | 读 | session(会话) |  | accountSetId, period |  | data |
| `Accounting_generalLedger` | GET | `/enterprise/accounting/ledger/general` | GENERALLEDGER | 读 | session(会话) |  | accountSetId, subjectCode, from, to |  | data |
| `Accounting_subsidiaryLedger` | GET | `/enterprise/accounting/ledger/subsidiary` | SUBSIDIARYLEDGER | 读 | session(会话) |  | page, pageSize, accountSetId, subjectCode, from, to, auxKey |  | data |
| `Accounting_trialBalance` | GET | `/enterprise/accounting/ledger/trial-balance` | 试算余额 | 读 | session(会话) |  | accountSetId, period |  | data |
| `Accounting_voucherSummary` | GET | `/enterprise/accounting/ledger/voucher-summary` | VOUCHER摘要 | 读 | session(会话) |  | accountSetId, from, to |  | data |
| `Accounting_openings` | GET | `/enterprise/accounting/openings` | OPENINGS | 读 | session(会话) |  | accountSetId, period |  | data |
| `Accounting_saveOpenings` | POST | `/enterprise/accounting/openings` | 保存OPENINGS | 写 | session(会话) |  |  | accountSetId, period, rows | data |
| `Accounting_confirmOpenings` | POST | `/enterprise/accounting/openings/confirm` | 确认OPENINGS | 写 | session(会话) |  |  | accountSetId, period | data |
| `Accounting_overview` | GET | `/enterprise/accounting/overview` | 概览 | 读 | session(会话) |  | accountSetId |  | data |
| `Accounting_profile` | GET | `/enterprise/accounting/profile` | 档案 | 读 | session(会话) |  | accountSetId |  | data |
| `Accounting_saveProfile` | POST | `/enterprise/accounting/profile` | 保存档案 | 写 | session(会话) |  |  | accountSetId, taxpayerType, accountingStandard, currency, startPeriod, remark | data |
| `Accounting_report` | GET | `/enterprise/accounting/report` | 报告 | 读 | session(会话) |  | accountSetId, type, period, scope |  | data |
| `Accounting_salarySheet` | GET | `/enterprise/accounting/salary/sheet` | SALARYSHEET | 读 | session(会话) |  | accountSetId, period |  | data |
| `Accounting_saveSalarySheet` | POST | `/enterprise/accounting/salary/sheet/save` | 保存SALARYSHEET | 写 | session(会话) |  |  | accountSetId, period, items | data |
| `Accounting_generateSalaryVoucher` | POST | `/enterprise/accounting/salary/sheet/voucher` | 生成SALARYVOUCHER | 写 | session(会话) |  |  | accountSetId, period, expenseSubjectCode | data |
| `Accounting_salarySheets` | GET | `/enterprise/accounting/salary/sheets` | SALARYSHEETS | 读 | session(会话) |  | page, pageSize, accountSetId |  | data |
| `Accounting_subjects` | GET | `/enterprise/accounting/subjects` | SUBJECTS | 读 | session(会话) |  | accountSetId |  | data |
| `Accounting_initSubjects` | POST | `/enterprise/accounting/subjects/init` | INITSUBJECTS | 写 | session(会话) |  |  | accountSetId, standard, reset | data |
| `Accounting_removeSubject` | POST | `/enterprise/accounting/subjects/remove` | 删除SUBJECT | 写 | session(会话) |  |  | accountSetId, id | data |
| `Accounting_saveSubject` | POST | `/enterprise/accounting/subjects/save` | 保存SUBJECT | 写 | session(会话) |  |  | id, accountSetId, code, name, category, direction, parentCode, isLeaf, enabled, auxTypes | data |
| `Accounting_transfer` | POST | `/enterprise/accounting/transfer` | 转接 | 写 | session(会话) |  |  | accountSetId, date, fromSubjectCode, toSubjectCode, amount, summary | data |
| `Accounting_vouchers` | GET | `/enterprise/accounting/vouchers` | VOUCHERS | 读 | session(会话) |  | page, pageSize, accountSetId, period, status, keyword |  | data |
| `Accounting_voucher` | GET | `/enterprise/accounting/vouchers/:id` | VOUCHER | 读 | session(会话) | id |  |  | data |
| `Accounting_importVouchers` | POST | `/enterprise/accounting/vouchers/import` | 导入VOUCHERS | 写 | session(会话) |  |  | accountSetId, rows | data |
| `Accounting_postVoucher` | POST | `/enterprise/accounting/vouchers/post` | 发表VOUCHER | 写 | session(会话) |  |  | accountSetId, id | data |
| `Accounting_removeVoucher` | POST | `/enterprise/accounting/vouchers/remove` | 删除VOUCHER | 写 | session(会话) |  |  | accountSetId, id | data |
| `Accounting_saveVoucher` | POST | `/enterprise/accounting/vouchers/save` | 保存VOUCHER | 写 | session(会话) |  |  | id, accountSetId, voucherWord, voucherDate, summary, attachmentCount, status, source, sourceRef, entries | data |
| `Accounting_unpostVoucher` | POST | `/enterprise/accounting/vouchers/unpost` | UNPOSTVOUCHER | 写 | session(会话) |  |  | accountSetId, id | data |

返回 `INDEX.md`。


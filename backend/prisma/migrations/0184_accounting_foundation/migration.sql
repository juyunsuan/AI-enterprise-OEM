-- 财务服务板块：账套记账内核（科目/期初/凭证/账簿/期末/出纳/资产/工资/预算/档案/发票台账/审计）
-- 报税链路（企享云账号池、申报单、材料包、外报通道）不在本迁移内改动。

ALTER TABLE `account_sets`
    ADD COLUMN `taxpayer_type` VARCHAR(16) NOT NULL DEFAULT 'GENERAL',
    ADD COLUMN `accounting_standard` VARCHAR(24) NOT NULL DEFAULT 'SMALL_ENTERPRISE',
    ADD COLUMN `currency` VARCHAR(8) NOT NULL DEFAULT 'CNY',
    ADD COLUMN `start_period` VARCHAR(16) NOT NULL DEFAULT '',
    ADD COLUMN `locked_period` VARCHAR(16) NOT NULL DEFAULT '',
    ADD COLUMN `remark` VARCHAR(500) NOT NULL DEFAULT '',
    ADD COLUMN `initialized_at` DATETIME(3) NULL,
    ADD COLUMN `opening_confirmed_at` DATETIME(3) NULL;

CREATE TABLE `accounting_subjects` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `category` VARCHAR(16) NOT NULL,
    `direction` VARCHAR(8) NOT NULL,
    `parent_code` VARCHAR(32) NOT NULL DEFAULT '',
    `level` INTEGER NOT NULL DEFAULT 1,
    `is_leaf` BOOLEAN NOT NULL DEFAULT true,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `aux_types` JSON NOT NULL,
    `preset` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `accounting_subjects_account_set_id_code_key`(`account_set_id`, `code`),
    INDEX `accounting_subjects_account_set_id_category_idx`(`account_set_id`, `category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_aux_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `type` VARCHAR(24) NOT NULL,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `accounting_aux_items_account_set_id_type_code_key`(`account_set_id`, `type`, `code`),
    INDEX `accounting_aux_items_account_set_id_type_idx`(`account_set_id`, `type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_opening_balances` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `period` VARCHAR(16) NOT NULL,
    `subject_code` VARCHAR(32) NOT NULL,
    `aux_key` VARCHAR(200) NOT NULL DEFAULT '',
    `debit` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `credit` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `accounting_opening_balances_set_period_subject_aux_key`(`account_set_id`, `period`, `subject_code`, `aux_key`),
    INDEX `accounting_opening_balances_account_set_id_period_idx`(`account_set_id`, `period`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_vouchers` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `voucher_word` VARCHAR(8) NOT NULL DEFAULT '记',
    `voucher_no` INTEGER NOT NULL,
    `period` VARCHAR(16) NOT NULL,
    `voucher_date` VARCHAR(10) NOT NULL,
    `summary` VARCHAR(200) NOT NULL DEFAULT '',
    `attachment_count` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    `source` VARCHAR(24) NOT NULL DEFAULT 'MANUAL',
    `source_ref` VARCHAR(64) NOT NULL DEFAULT '',
    `created_by` VARCHAR(64) NOT NULL DEFAULT '',
    `posted_by` VARCHAR(64) NOT NULL DEFAULT '',
    `posted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `accounting_vouchers_set_word_period_no_key`(`account_set_id`, `voucher_word`, `period`, `voucher_no`),
    INDEX `accounting_vouchers_account_set_id_period_status_idx`(`account_set_id`, `period`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_voucher_entries` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `voucher_id` INTEGER NOT NULL,
    `line_no` INTEGER NOT NULL,
    `summary` VARCHAR(200) NOT NULL DEFAULT '',
    `subject_code` VARCHAR(32) NOT NULL,
    `subject_name` VARCHAR(120) NOT NULL DEFAULT '',
    `debit` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `credit` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `aux` JSON NOT NULL,
    `cashflow_item` VARCHAR(64) NOT NULL DEFAULT '',
    INDEX `accounting_voucher_entries_voucher_id_idx`(`voucher_id`),
    INDEX `accounting_voucher_entries_subject_code_idx`(`subject_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_periods` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `period` VARCHAR(16) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'OPEN',
    `closed_by` VARCHAR(64) NOT NULL DEFAULT '',
    `closed_at` DATETIME(3) NULL,
    `closing_voucher_id` INTEGER NOT NULL DEFAULT 0,
    UNIQUE INDEX `accounting_periods_account_set_id_period_key`(`account_set_id`, `period`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_bank_lines` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `bank_account` VARCHAR(120) NOT NULL DEFAULT '',
    `date` VARCHAR(10) NOT NULL,
    `summary` VARCHAR(200) NOT NULL DEFAULT '',
    `income` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `expense` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `balance` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'UNMATCHED',
    `voucher_id` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `accounting_bank_lines_account_set_id_status_idx`(`account_set_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_fixed_assets` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `category` VARCHAR(64) NOT NULL DEFAULT '',
    `department` VARCHAR(64) NOT NULL DEFAULT '',
    `original_value` DECIMAL(18, 2) NOT NULL,
    `salvage_rate` DECIMAL(8, 2) NOT NULL DEFAULT 5,
    `useful_life_months` INTEGER NOT NULL,
    `start_date` VARCHAR(10) NOT NULL,
    `method` VARCHAR(24) NOT NULL DEFAULT 'STRAIGHT_LINE',
    `accumulated_depreciation` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'IN_USE',
    `note` VARCHAR(500) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `accounting_fixed_assets_account_set_id_code_key`(`account_set_id`, `code`),
    INDEX `accounting_fixed_assets_account_set_id_status_idx`(`account_set_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_depreciations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `asset_id` INTEGER NOT NULL,
    `period` VARCHAR(16) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `voucher_id` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `accounting_depreciations_asset_id_period_key`(`asset_id`, `period`),
    INDEX `accounting_depreciations_account_set_id_period_idx`(`account_set_id`, `period`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_salary_sheets` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `period` VARCHAR(16) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    `total_gross` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `total_social` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `total_iit` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `total_net` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `voucher_id` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `accounting_salary_sheets_account_set_id_period_key`(`account_set_id`, `period`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_salary_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `sheet_id` INTEGER NOT NULL,
    `employee_name` VARCHAR(80) NOT NULL,
    `department` VARCHAR(64) NOT NULL DEFAULT '',
    `gross` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `social` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `housing_fund` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `iit` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `net` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `note` VARCHAR(200) NOT NULL DEFAULT '',
    INDEX `accounting_salary_items_sheet_id_idx`(`sheet_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_budgets` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `year` INTEGER NOT NULL,
    `period_type` VARCHAR(8) NOT NULL DEFAULT 'MONTH',
    `period` VARCHAR(16) NOT NULL DEFAULT '',
    `subject_code` VARCHAR(32) NOT NULL,
    `department` VARCHAR(64) NOT NULL DEFAULT '',
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `note` VARCHAR(200) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    INDEX `accounting_budgets_account_set_id_year_idx`(`account_set_id`, `year`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_archives` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `category` VARCHAR(24) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `period` VARCHAR(16) NOT NULL DEFAULT '',
    `file_name` VARCHAR(200) NOT NULL,
    `file_key` VARCHAR(500) NOT NULL,
    `file_url` VARCHAR(500) NOT NULL DEFAULT '',
    `size_bytes` INTEGER NOT NULL DEFAULT 0,
    `mime` VARCHAR(120) NOT NULL DEFAULT '',
    `uploaded_by` VARCHAR(64) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `accounting_archives_account_set_id_category_idx`(`account_set_id`, `category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_invoice_entries` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `direction` VARCHAR(8) NOT NULL,
    `invoice_no` VARCHAR(64) NOT NULL DEFAULT '',
    `invoice_type` VARCHAR(32) NOT NULL DEFAULT '',
    `invoice_date` VARCHAR(10) NOT NULL DEFAULT '',
    `counterparty` VARCHAR(200) NOT NULL DEFAULT '',
    `tax_no` VARCHAR(64) NOT NULL DEFAULT '',
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `tax` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `total` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'UNPOSTED',
    `voucher_id` INTEGER NOT NULL DEFAULT 0,
    `note` VARCHAR(500) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `accounting_invoice_entries_account_set_id_direction_idx`(`account_set_id`, `direction`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `accounting_audit_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_set_id` INTEGER NOT NULL,
    `user_id` VARCHAR(64) NOT NULL,
    `action` VARCHAR(48) NOT NULL,
    `target_type` VARCHAR(24) NOT NULL DEFAULT '',
    `target_id` VARCHAR(64) NOT NULL DEFAULT '',
    `detail` VARCHAR(500) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `accounting_audit_logs_account_set_id_created_at_idx`(`account_set_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `accounting_voucher_entries`
    ADD CONSTRAINT `accounting_voucher_entries_voucher_id_fkey`
    FOREIGN KEY (`voucher_id`) REFERENCES `accounting_vouchers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `accounting_salary_items`
    ADD CONSTRAINT `accounting_salary_items_sheet_id_fkey`
    FOREIGN KEY (`sheet_id`) REFERENCES `accounting_salary_sheets`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

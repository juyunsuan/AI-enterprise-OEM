-- 服务市集：类目配置、店铺、商品/规格、订单、交付、数字授权、收益/结算/提现、保证金、售后、设置与审计。
CREATE TABLE `service_market_category_settings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `category_id` VARCHAR(64) NOT NULL,
    `domain` VARCHAR(16) NOT NULL DEFAULT '',
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `commission_rate_bps` INTEGER NOT NULL DEFAULT 0,
    `deposit_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_category_settings_category_id_key`(`category_id`),
    INDEX `service_market_category_settings_domain_enabled_sort_order_idx`(`domain`, `enabled`, `sort_order`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_stores` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `logo` VARCHAR(500) NOT NULL DEFAULT '',
    `intro` TEXT NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `service_desk_site_id` VARCHAR(64) NOT NULL DEFAULT '',
    `service_desk_ai_agent_id` VARCHAR(64) NOT NULL DEFAULT '',
    `rating` DECIMAL(3, 2) NOT NULL DEFAULT 0,
    `sales_count` INTEGER NOT NULL DEFAULT 0,
    `audit_note` VARCHAR(500) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_stores_provider_user_id_key`(`provider_user_id`),
    INDEX `service_market_stores_status_updated_at_idx`(`status`, `updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_settlement_accounts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `method` VARCHAR(16) NOT NULL DEFAULT 'BANK',
    `holder` VARCHAR(120) NOT NULL DEFAULT '',
    `account_no` VARCHAR(120) NOT NULL DEFAULT '',
    `bank_name` VARCHAR(120) NOT NULL DEFAULT '',
    `verified` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_settlement_accounts_provider_user_id_key`(`provider_user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_products` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `product_no` VARCHAR(32) NOT NULL,
    `store_id` INTEGER NOT NULL,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `domain` VARCHAR(16) NOT NULL,
    `category_id` VARCHAR(64) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `subtitle` VARCHAR(200) NOT NULL DEFAULT '',
    `description` TEXT NOT NULL,
    `tags` VARCHAR(300) NOT NULL DEFAULT '',
    `type` VARCHAR(16) NOT NULL DEFAULT 'SERVICE',
    `digital_scope` VARCHAR(16) NOT NULL DEFAULT '',
    `spec_mode` VARCHAR(16) NOT NULL DEFAULT 'GENERIC',
    `price_guide_mode` VARCHAR(16) NOT NULL DEFAULT 'NONE',
    `status` VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    `delivery_mode` VARCHAR(16) NOT NULL DEFAULT 'REMOTE',
    `province` VARCHAR(48) NOT NULL DEFAULT '',
    `city` VARCHAR(48) NOT NULL DEFAULT '',
    `response_time` VARCHAR(64) NOT NULL DEFAULT '',
    `sales_count` INTEGER NOT NULL DEFAULT 0,
    `listing_id` INTEGER NULL,
    `audit_note` VARCHAR(500) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_products_product_no_key`(`product_no`),
    INDEX `service_market_products_domain_status_category_id_idx`(`domain`, `status`, `category_id`),
    INDEX `service_market_products_provider_user_id_status_idx`(`provider_user_id`, `status`),
    INDEX `service_market_products_store_id_status_idx`(`store_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_product_specs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `price_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `guide_mode` VARCHAR(16) NOT NULL DEFAULT 'NONE',
    `standard_points` DECIMAL(18, 4) NULL,
    `reference_points` DECIMAL(18, 4) NULL,
    `delivery_days` INTEGER NOT NULL DEFAULT 0,
    `license_count` INTEGER NOT NULL DEFAULT 0,
    `asset_id` VARCHAR(128) NOT NULL DEFAULT '',
    `folder_id` INTEGER NULL,
    `license_meta` JSON NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_product_specs_product_id_name_key`(`product_id`, `name`),
    INDEX `service_market_product_specs_product_id_enabled_sort_order_idx`(`product_id`, `enabled`, `sort_order`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_orders` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_no` VARCHAR(32) NOT NULL,
    `buyer_user_id` VARCHAR(64) NOT NULL,
    `buyer_subject` VARCHAR(16) NOT NULL DEFAULT 'PERSONAL',
    `enterprise_id` INTEGER NULL,
    `store_id` INTEGER NOT NULL,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `total_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `commission_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `income_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `refunded_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PAID',
    `pay_tx_id` INTEGER NOT NULL DEFAULT 0,
    `remark` VARCHAR(500) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_orders_order_no_key`(`order_no`),
    INDEX `service_market_orders_buyer_user_id_created_at_idx`(`buyer_user_id`, `created_at`),
    INDEX `service_market_orders_provider_user_id_status_created_at_idx`(`provider_user_id`, `status`, `created_at`),
    INDEX `service_market_orders_store_id_status_idx`(`store_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_order_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_id` INTEGER NOT NULL,
    `product_id` INTEGER NOT NULL,
    `spec_id` INTEGER NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `spec_name` VARCHAR(120) NOT NULL DEFAULT '',
    `type` VARCHAR(16) NOT NULL DEFAULT 'SERVICE',
    `unit_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `quantity` INTEGER NOT NULL DEFAULT 1,
    `category_id` VARCHAR(64) NOT NULL,
    `commission_rate_bps` INTEGER NOT NULL DEFAULT 0,
    `commission_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `income_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `refunded_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `fulfillment_status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `service_market_order_items_order_id_idx`(`order_id`),
    INDEX `service_market_order_items_product_id_idx`(`product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_deliveries` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_item_id` INTEGER NOT NULL,
    `type` VARCHAR(16) NOT NULL DEFAULT 'MANUAL',
    `access_id` INTEGER NULL,
    `asset_key` VARCHAR(500) NOT NULL DEFAULT '',
    `card_batch` VARCHAR(64) NOT NULL DEFAULT '',
    `license_file` VARCHAR(500) NOT NULL DEFAULT '',
    `license_meta` JSON NOT NULL,
    `note` TEXT NOT NULL,
    `delivered_at` DATETIME(3) NULL,
    `confirmed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `service_market_deliveries_order_item_id_key`(`order_item_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_digital_accesses` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `order_item_id` INTEGER NOT NULL,
    `buyer_user_id` VARCHAR(64) NOT NULL,
    `owner_user_id` VARCHAR(64) NOT NULL,
    `scope_type` VARCHAR(16) NOT NULL,
    `asset_id` VARCHAR(128) NOT NULL DEFAULT '',
    `folder_id` INTEGER NULL,
    `folder_snapshot` JSON NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    `granted_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revoked_at` DATETIME(3) NULL,
    `download_count` INTEGER NOT NULL DEFAULT 0,
    `last_download_at` DATETIME(3) NULL,
    UNIQUE INDEX `service_market_digital_accesses_order_item_id_key`(`order_item_id`),
    INDEX `service_market_digital_accesses_buyer_user_id_status_idx`(`buyer_user_id`, `status`),
    INDEX `service_market_digital_accesses_folder_id_status_idx`(`folder_id`, `status`),
    INDEX `sm_digital_access_owner_asset_status_idx`(`owner_user_id`, `asset_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_income_accounts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `available_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `frozen_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `negative_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `total_income_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `total_commission_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `total_withdrawn_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_income_accounts_provider_user_id_key`(`provider_user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_income_txs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `account_id` INTEGER NOT NULL,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `type` VARCHAR(24) NOT NULL,
    `amount` DECIMAL(18, 4) NOT NULL,
    `balance_points` DECIMAL(18, 4) NOT NULL,
    `ref_type` VARCHAR(32) NOT NULL DEFAULT '',
    `ref_id` VARCHAR(64) NOT NULL DEFAULT '',
    `remark` VARCHAR(500) NOT NULL DEFAULT '',
    `idempotency_key` VARCHAR(96) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `service_market_income_txs_idempotency_key_key`(`idempotency_key`),
    INDEX `service_market_income_txs_account_id_created_at_idx`(`account_id`, `created_at`),
    INDEX `service_market_income_txs_provider_user_id_type_idx`(`provider_user_id`, `type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_settlements` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `settlement_no` VARCHAR(32) NOT NULL,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `order_id` INTEGER NOT NULL,
    `gross_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `commission_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `net_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'SETTLED',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_settlements_settlement_no_key`(`settlement_no`),
    UNIQUE INDEX `service_market_settlements_order_id_key`(`order_id`),
    INDEX `service_market_settlements_provider_user_id_created_at_idx`(`provider_user_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_withdrawals` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `withdrawal_no` VARCHAR(32) NOT NULL,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `apply_points` DECIMAL(18, 4) NOT NULL,
    `fee_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `net_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `currency` VARCHAR(8) NOT NULL DEFAULT 'CNY',
    `rate` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `net_amount_cents` INTEGER NOT NULL DEFAULT 0,
    `method` VARCHAR(16) NOT NULL DEFAULT 'OFFLINE',
    `account_snapshot` JSON NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `audit_note` VARCHAR(500) NOT NULL DEFAULT '',
    `voucher` VARCHAR(500) NOT NULL DEFAULT '',
    `voucher_no` VARCHAR(120) NOT NULL DEFAULT '',
    `paid_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_withdrawals_withdrawal_no_key`(`withdrawal_no`),
    INDEX `service_market_withdrawals_provider_user_id_created_at_idx`(`provider_user_id`, `created_at`),
    INDEX `service_market_withdrawals_status_created_at_idx`(`status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_deposits` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `category_id` VARCHAR(64) NOT NULL,
    `required_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `paid_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `deducted_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    `paid_tx_id` INTEGER NOT NULL DEFAULT 0,
    `refunded_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `refunded_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_deposits_provider_user_id_category_id_key`(`provider_user_id`, `category_id`),
    INDEX `service_market_deposits_provider_user_id_status_idx`(`provider_user_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_deposit_txs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `deposit_id` INTEGER NOT NULL,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `type` VARCHAR(16) NOT NULL,
    `amount` DECIMAL(18, 4) NOT NULL,
    `balance_points` DECIMAL(18, 4) NOT NULL,
    `ref_type` VARCHAR(32) NOT NULL DEFAULT '',
    `ref_id` VARCHAR(64) NOT NULL DEFAULT '',
    `remark` VARCHAR(500) NOT NULL DEFAULT '',
    `idempotency_key` VARCHAR(96) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `service_market_deposit_txs_idempotency_key_key`(`idempotency_key`),
    INDEX `service_market_deposit_txs_deposit_id_created_at_idx`(`deposit_id`, `created_at`),
    INDEX `service_market_deposit_txs_provider_user_id_type_idx`(`provider_user_id`, `type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_after_sales` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `after_sale_no` VARCHAR(32) NOT NULL,
    `order_id` INTEGER NOT NULL,
    `order_item_id` INTEGER NOT NULL,
    `buyer_user_id` VARCHAR(64) NOT NULL,
    `provider_user_id` VARCHAR(64) NOT NULL,
    `type` VARCHAR(24) NOT NULL DEFAULT 'REFUND',
    `apply_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `reason` VARCHAR(500) NOT NULL DEFAULT '',
    `evidence` JSON NOT NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    `provider_decision` VARCHAR(16) NOT NULL DEFAULT '',
    `provider_note` VARCHAR(500) NOT NULL DEFAULT '',
    `platform_decision` VARCHAR(16) NOT NULL DEFAULT '',
    `platform_note` VARCHAR(500) NOT NULL DEFAULT '',
    `refund_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `deadline_at` DATETIME(3) NULL,
    `resolved_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_after_sales_after_sale_no_key`(`after_sale_no`),
    INDEX `service_market_after_sales_order_id_status_idx`(`order_id`, `status`),
    INDEX `service_market_after_sales_buyer_user_id_created_at_idx`(`buyer_user_id`, `created_at`),
    INDEX `service_market_after_sales_provider_user_id_status_idx`(`provider_user_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_settings` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `key` VARCHAR(64) NOT NULL,
    `value` JSON NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `service_market_settings_key_key`(`key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `service_market_audit_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `target_type` VARCHAR(32) NOT NULL,
    `target_id` VARCHAR(64) NOT NULL,
    `action` VARCHAR(64) NOT NULL,
    `operator` VARCHAR(64) NOT NULL DEFAULT '',
    `before` JSON NOT NULL,
    `after` JSON NOT NULL,
    `note` VARCHAR(500) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `service_market_audit_logs_target_type_target_id_created_at_idx`(`target_type`, `target_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

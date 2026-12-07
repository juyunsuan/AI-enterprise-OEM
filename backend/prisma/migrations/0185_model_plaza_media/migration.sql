-- 模型广场：MediaKit / 方舟 / 豆包语音多产品线 + 多单位计量 + 可选账单对账
-- 设计口径：MediaKit、方舟、豆包语音凭证与账单相互独立；AK/SK 自动对账非必填。

ALTER TABLE `model_upstreams`
    ADD COLUMN `config` JSON NULL;

ALTER TABLE `model_catalog`
    ADD COLUMN `metering` JSON NULL;

CREATE TABLE `model_tasks` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `api_key_id` INTEGER NULL,
    `catalog_id` INTEGER NOT NULL,
    `upstream_id` INTEGER NOT NULL DEFAULT 0,
    `provider` VARCHAR(24) NOT NULL,
    `model_key` VARCHAR(128) NOT NULL,
    `source` VARCHAR(16) NOT NULL,
    `request_id` VARCHAR(64) NOT NULL,
    `upstream_task_id` VARCHAR(128) NOT NULL DEFAULT '',
    `status` VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
    `settle_state` VARCHAR(16) NOT NULL DEFAULT 'RESERVED',
    `request_json` JSON NULL,
    `result_json` JSON NULL,
    `price_snapshot` JSON NULL,
    `estimated_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `reserved_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `charged_points` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `rmb_cost` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `upstream_cost_rmb` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `error_code` VARCHAR(64) NOT NULL DEFAULT '',
    `error_message` VARCHAR(500) NOT NULL DEFAULT '',
    `callback_token` VARCHAR(64) NOT NULL DEFAULT '',
    `expires_at` DATETIME(3) NULL,
    `finished_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `model_tasks_request_id_key`(`request_id`),
    INDEX `model_tasks_user_id_created_at_idx`(`user_id`, `created_at`),
    INDEX `model_tasks_settle_state_updated_at_idx`(`settle_state`, `updated_at`),
    INDEX `model_tasks_upstream_task_id_idx`(`upstream_task_id`),
    INDEX `model_tasks_catalog_id_created_at_idx`(`catalog_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `model_usage_lines` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `usage_log_id` INTEGER NULL,
    `task_id` INTEGER NULL,
    `user_id` VARCHAR(64) NOT NULL,
    `catalog_id` INTEGER NULL,
    `upstream_id` INTEGER NOT NULL DEFAULT 0,
    `provider` VARCHAR(24) NOT NULL DEFAULT '',
    `model_key` VARCHAR(128) NOT NULL,
    `unit` VARCHAR(16) NOT NULL,
    `dimension` VARCHAR(32) NOT NULL DEFAULT '',
    `quantity` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `unit_scale` DECIMAL(18, 6) NOT NULL DEFAULT 1,
    `coefficient` DECIMAL(18, 6) NOT NULL DEFAULT 1,
    `list_unit_price_rmb` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `sale_unit_price_rmb` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `upstream_cost_rmb` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `sale_rmb` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `points_cost` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `tier_json` JSON NULL,
    `settle_state` VARCHAR(16) NOT NULL DEFAULT 'SETTLED',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `model_usage_lines_usage_log_id_idx`(`usage_log_id`),
    INDEX `model_usage_lines_task_id_idx`(`task_id`),
    INDEX `model_usage_lines_user_id_created_at_idx`(`user_id`, `created_at`),
    INDEX `model_usage_lines_catalog_id_created_at_idx`(`catalog_id`, `created_at`),
    INDEX `model_usage_lines_unit_created_at_idx`(`unit`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `model_task_assets` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `task_id` INTEGER NOT NULL,
    `asset_id` INTEGER NOT NULL DEFAULT 0,
    `kind` VARCHAR(16) NOT NULL DEFAULT 'file',
    `name` VARCHAR(200) NOT NULL DEFAULT '',
    `url` VARCHAR(500) NOT NULL DEFAULT '',
    `upstream_url` VARCHAR(500) NOT NULL DEFAULT '',
    `expires_at` DATETIME(3) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'SAVED',
    `message` VARCHAR(200) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `model_task_assets_task_id_idx`(`task_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `upstream_bill_snapshots` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `provider` VARCHAR(24) NOT NULL,
    `period` VARCHAR(10) NOT NULL,
    `product` VARCHAR(128) NOT NULL DEFAULT '',
    `tool` VARCHAR(128) NOT NULL DEFAULT '',
    `unit` VARCHAR(16) NOT NULL DEFAULT '',
    `quantity` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `amount_rmb` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `internal_cost_rmb` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `variance_rmb` DECIMAL(18, 6) NOT NULL DEFAULT 0,
    `source` VARCHAR(16) NOT NULL DEFAULT 'API',
    `raw` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `upstream_bill_snapshots_provider_period_product_tool_unit_key`(`provider`, `period`, `product`, `tool`, `unit`),
    INDEX `upstream_bill_snapshots_period_idx`(`period`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `billing_reconcile_runs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `provider` VARCHAR(24) NOT NULL DEFAULT 'ALL',
    `period` VARCHAR(10) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'RUNNING',
    `scanned` INTEGER NOT NULL DEFAULT 0,
    `matched` INTEGER NOT NULL DEFAULT 0,
    `drift` INTEGER NOT NULL DEFAULT 0,
    `message` VARCHAR(500) NOT NULL DEFAULT '',
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finished_at` DATETIME(3) NULL,
    INDEX `billing_reconcile_runs_period_provider_idx`(`period`, `provider`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `billing_credentials` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `provider` VARCHAR(24) NOT NULL DEFAULT 'Volcengine',
    `access_key_cipher` VARCHAR(1024) NOT NULL DEFAULT '',
    `secret_key_cipher` VARCHAR(1024) NOT NULL DEFAULT '',
    `region` VARCHAR(32) NOT NULL DEFAULT 'cn-beijing',
    `action` VARCHAR(64) NOT NULL DEFAULT 'ListBillOverviewByProd',
    `version` VARCHAR(16) NOT NULL DEFAULT '2022-01-01',
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `remark` VARCHAR(200) NOT NULL DEFAULT '',
    `updated_by` VARCHAR(64) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `billing_credentials_provider_key`(`provider`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `billing_product_map` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `product` VARCHAR(128) NOT NULL,
    `provider` VARCHAR(24) NOT NULL,
    `tool` VARCHAR(128) NOT NULL DEFAULT '',
    `unit` VARCHAR(16) NOT NULL DEFAULT '',
    `remark` VARCHAR(200) NOT NULL DEFAULT '',
    UNIQUE INDEX `billing_product_map_product_key`(`product`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
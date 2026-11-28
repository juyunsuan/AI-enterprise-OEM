-- 智慧分析 · 资产数据台（S0）：资产主数据 / 行情 / 多源估值 / 新闻 / 持仓 / 贷款台账 / 导入批次。
-- 全部按 user_id 归属；不加外键，删除分析产物不影响原始台账。

CREATE TABLE `insight_market_instruments` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `symbol` VARCHAR(64) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `market` VARCHAR(16) NOT NULL DEFAULT 'CN',
    `asset_class` VARCHAR(16) NOT NULL DEFAULT 'equity',
    `currency` VARCHAR(8) NOT NULL DEFAULT 'CNY',
    `industry` VARCHAR(120) NOT NULL DEFAULT '',
    `tags` JSON NOT NULL DEFAULT (JSON_ARRAY()),
    `status` VARCHAR(16) NOT NULL DEFAULT 'active',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `insight_market_instruments_user_symbol_key`(`user_id`, `symbol`),
    INDEX `insight_market_instruments_user_market_asset_class_idx`(`user_id`, `market`, `asset_class`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_market_quotes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `symbol` VARCHAR(64) NOT NULL,
    `trade_date` DATE NOT NULL,
    `open` DECIMAL(20, 6) NULL,
    `high` DECIMAL(20, 6) NULL,
    `low` DECIMAL(20, 6) NULL,
    `close` DECIMAL(20, 6) NOT NULL,
    `adj_close` DECIMAL(20, 6) NULL,
    `volume` DECIMAL(24, 4) NULL,
    `amount` DECIMAL(24, 4) NULL,
    `import_id` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `insight_market_quotes_user_symbol_date_key`(`user_id`, `symbol`, `trade_date`),
    INDEX `insight_market_quotes_user_symbol_trade_date_idx`(`user_id`, `symbol`, `trade_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_asset_valuations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `symbol` VARCHAR(64) NOT NULL,
    `source` VARCHAR(80) NOT NULL,
    `kind` VARCHAR(40) NOT NULL DEFAULT 'estimate',
    `value` DECIMAL(24, 6) NOT NULL,
    `currency` VARCHAR(8) NOT NULL DEFAULT 'CNY',
    `confidence` DECIMAL(8, 4) NULL,
    `valued_at` DATETIME(3) NULL,
    `written_at` DATETIME(3) NULL,
    `cycle` INTEGER NULL,
    `raw` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `import_id` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `insight_asset_valuations_user_symbol_valued_at_idx`(`user_id`, `symbol`, `valued_at`),
    INDEX `insight_asset_valuations_user_source_kind_idx`(`user_id`, `source`, `kind`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_market_news` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `symbol` VARCHAR(64) NOT NULL DEFAULT '',
    `title` VARCHAR(300) NOT NULL,
    `source_url` VARCHAR(1000) NOT NULL DEFAULT '',
    `published_at` DATETIME(3) NOT NULL,
    `content` TEXT NOT NULL,
    `content_hash` VARCHAR(64) NOT NULL DEFAULT '',
    `sentiment` VARCHAR(16) NOT NULL DEFAULT 'unknown',
    `sentiment_score` DECIMAL(8, 4) NULL,
    `model` VARCHAR(128) NOT NULL DEFAULT '',
    `import_id` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `insight_market_news_user_hash_key`(`user_id`, `content_hash`),
    INDEX `insight_market_news_user_symbol_published_at_idx`(`user_id`, `symbol`, `published_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_market_portfolios` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `base_currency` VARCHAR(8) NOT NULL DEFAULT 'CNY',
    `benchmark_symbol` VARCHAR(64) NOT NULL DEFAULT '',
    `as_of_date` DATE NOT NULL,
    `holdings` JSON NOT NULL DEFAULT (JSON_ARRAY()),
    `note` VARCHAR(1000) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    INDEX `insight_market_portfolios_user_updated_at_idx`(`user_id`, `updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_credit_snapshots` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `as_of_date` DATE NOT NULL,
    `source_file_name` VARCHAR(300) NOT NULL DEFAULT '',
    `row_count` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'success',
    `error` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `insight_credit_snapshots_user_as_of_date_idx`(`user_id`, `as_of_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_credit_loans` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `snapshot_id` INTEGER NOT NULL,
    `loan_id` VARCHAR(120) NOT NULL,
    `counterparty` VARCHAR(200) NOT NULL DEFAULT '',
    `industry` VARCHAR(120) NOT NULL DEFAULT '',
    `region` VARCHAR(120) NOT NULL DEFAULT '',
    `product` VARCHAR(120) NOT NULL DEFAULT '',
    `currency` VARCHAR(8) NOT NULL DEFAULT 'CNY',
    `balance` DECIMAL(20, 2) NOT NULL,
    `original_amount` DECIMAL(20, 2) NULL,
    `interest_rate` DECIMAL(12, 6) NULL,
    `start_date` DATE NULL,
    `maturity_date` DATE NULL,
    `dpd` INTEGER NOT NULL DEFAULT 0,
    `stage` VARCHAR(20) NOT NULL DEFAULT '',
    `classification` VARCHAR(40) NOT NULL DEFAULT '',
    `collateral_value` DECIMAL(20, 2) NULL,
    `collateral_type` VARCHAR(80) NOT NULL DEFAULT '',
    `ltv` DECIMAL(10, 4) NULL,
    `forbearance` BOOLEAN NOT NULL DEFAULT false,
    `restructured` BOOLEAN NOT NULL DEFAULT false,
    `status` VARCHAR(40) NOT NULL DEFAULT '',
    `raw` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `import_id` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `insight_credit_loans_snapshot_loan_key`(`snapshot_id`, `loan_id`),
    INDEX `insight_credit_loans_user_industry_idx`(`user_id`, `industry`),
    INDEX `insight_credit_loans_user_dpd_idx`(`user_id`, `dpd`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_asset_imports` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(40) NOT NULL,
    `file_name` VARCHAR(300) NOT NULL DEFAULT '',
    `rows` INTEGER NOT NULL DEFAULT 0,
    `inserted` INTEGER NOT NULL DEFAULT 0,
    `updated` INTEGER NOT NULL DEFAULT 0,
    `skipped` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'success',
    `errors` JSON NOT NULL DEFAULT (JSON_ARRAY()),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `insight_asset_imports_user_kind_created_at_idx`(`user_id`, `kind`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_asset_analyses` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(40) NOT NULL,
    `title` VARCHAR(200) NOT NULL DEFAULT '',
    `status` VARCHAR(16) NOT NULL DEFAULT 'success',
    `input` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `result` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `model` VARCHAR(128) NOT NULL DEFAULT '',
    `error` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `insight_asset_analyses_user_kind_created_at_idx`(`user_id`, `kind`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_credit_model_datasets` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `label_column` VARCHAR(80) NOT NULL DEFAULT 'label',
    `rows` JSON NOT NULL DEFAULT (JSON_ARRAY()),
    `row_count` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `insight_credit_model_datasets_user_created_at_idx`(`user_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_abs_deals` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'success',
    `version` INTEGER NOT NULL DEFAULT 1,
    `input` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `result` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `error` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `insight_abs_deals_user_created_at_idx`(`user_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_rwa_assets` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `chain_id` INTEGER NOT NULL,
    `contract` VARCHAR(120) NOT NULL,
    `token_id` VARCHAR(120) NOT NULL,
    `definition_url` VARCHAR(1000) NOT NULL DEFAULT '',
    `operating_agreement` VARCHAR(1000) NOT NULL DEFAULT '',
    `status` VARCHAR(40) NOT NULL DEFAULT 'active',
    `recovery_status` VARCHAR(40) NOT NULL DEFAULT 'normal',
    `reference_price` DECIMAL(24, 8) NULL,
    `max_price_deviation` DECIMAL(10, 6) NULL,
    `max_quote_age` INTEGER NULL,
    `max_ltv` DECIMAL(10, 6) NULL,
    `raw` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `insight_rwa_assets_user_chain_contract_token_key`(`user_id`, `chain_id`, `contract`, `token_id`),
    INDEX `insight_rwa_assets_user_chain_status_idx`(`user_id`, `chain_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_rwa_valuations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `chain_id` INTEGER NOT NULL,
    `contract` VARCHAR(120) NOT NULL,
    `token_id` VARCHAR(120) NOT NULL,
    `source` VARCHAR(80) NOT NULL,
    `value` DECIMAL(24, 8) NOT NULL,
    `currency` VARCHAR(8) NOT NULL DEFAULT 'USD',
    `confidence` DECIMAL(8, 4) NULL,
    `valued_at` DATETIME(3) NOT NULL,
    `written_at` DATETIME(3) NULL,
    `cycle` INTEGER NULL,
    `raw` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `insight_rwa_valuations_user_source_time_key`(`user_id`, `chain_id`, `contract`, `token_id`, `source`, `valued_at`),
    INDEX `insight_rwa_valuations_user_token_time_idx`(`user_id`, `chain_id`, `contract`, `token_id`, `valued_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_rwa_quotes` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `chain_id` INTEGER NOT NULL,
    `contract` VARCHAR(120) NOT NULL,
    `token_id` VARCHAR(120) NOT NULL,
    `source` VARCHAR(80) NOT NULL,
    `price` DECIMAL(24, 8) NOT NULL,
    `currency` VARCHAR(8) NOT NULL DEFAULT 'USD',
    `timestamp` DATETIME(3) NOT NULL,
    `duration` INTEGER NULL,
    `raw` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `insight_rwa_quotes_user_source_time_key`(`user_id`, `chain_id`, `contract`, `token_id`, `source`, `timestamp`),
    INDEX `insight_rwa_quotes_user_token_time_idx`(`user_id`, `chain_id`, `contract`, `token_id`, `timestamp`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_rwa_settlements` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `chain_id` INTEGER NOT NULL,
    `contract` VARCHAR(120) NOT NULL,
    `token_id` VARCHAR(120) NOT NULL,
    `tx_hash` VARCHAR(120) NOT NULL,
    `type` VARCHAR(24) NOT NULL DEFAULT 'trade',
    `buyer` VARCHAR(200) NOT NULL DEFAULT '',
    `seller` VARCHAR(200) NOT NULL DEFAULT '',
    `borrower` VARCHAR(200) NOT NULL DEFAULT '',
    `price` DECIMAL(24, 8) NULL,
    `payoff` DECIMAL(24, 8) NULL,
    `max_repayment` DECIMAL(24, 8) NULL,
    `fee` DECIMAL(24, 8) NULL,
    `collateral_value` DECIMAL(24, 8) NULL,
    `settled_at` DATETIME(3) NOT NULL,
    `status` VARCHAR(40) NOT NULL DEFAULT 'settled',
    `raw` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `insight_rwa_settlements_user_tx_key`(`user_id`, `tx_hash`),
    INDEX `insight_rwa_settlements_user_token_time_idx`(`user_id`, `chain_id`, `contract`, `token_id`, `settled_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `insight_agent_runs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `tool` VARCHAR(40) NOT NULL,
    `skill_slug` VARCHAR(120) NOT NULL,
    `skill_version` VARCHAR(32) NOT NULL DEFAULT '1.0.0',
    `target_kind` VARCHAR(24) NOT NULL DEFAULT 'DESKTOP',
    `host_id` VARCHAR(120) NOT NULL DEFAULT '',
    `command_code` VARCHAR(120) NOT NULL DEFAULT '',
    `status` VARCHAR(24) NOT NULL DEFAULT 'queued',
    `input` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `result` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `artifact_path` VARCHAR(1000) NOT NULL DEFAULT '',
    `usage` JSON NOT NULL DEFAULT (JSON_OBJECT()),
    `error` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `insight_agent_runs_user_command_key`(`user_id`, `command_code`),
    INDEX `insight_agent_runs_user_tool_created_at_idx`(`user_id`, `tool`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

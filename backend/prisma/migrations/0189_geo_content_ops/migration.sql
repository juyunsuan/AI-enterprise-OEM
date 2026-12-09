-- GEO 运营增强：问题库 / 知识库 / 产品 SKU / 渠道账户 / 投放任务 / 内容 / 任务扫描 / 诊断 / 月度快照
ALTER TABLE `geo_projects`
    ADD COLUMN `primary_platforms` JSON NOT NULL,
    ADD COLUMN `detect_status` VARCHAR(16) NOT NULL DEFAULT '',
    ADD COLUMN `last_diagnosis_at` DATETIME(3) NULL;

ALTER TABLE `geo_questions`
    ADD COLUMN `library_id` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `intent_stage` VARCHAR(32) NOT NULL DEFAULT '',
    ADD COLUMN `source` VARCHAR(16) NOT NULL DEFAULT 'MANUAL';

CREATE TABLE `geo_question_libraries` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `project_id` INTEGER NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `description` VARCHAR(500) NOT NULL DEFAULT '',
    `source` VARCHAR(16) NOT NULL DEFAULT 'MANUAL',
    `created_by` VARCHAR(64) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `geo_question_libraries_project_id_idx`(`project_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_knowledge_bases` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `project_id` INTEGER NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `description` VARCHAR(500) NOT NULL DEFAULT '',
    `content` LONGTEXT NOT NULL,
    `attachments` JSON NOT NULL,
    `kb_space_id` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    `created_by` VARCHAR(64) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `geo_knowledge_bases_project_id_kind_idx`(`project_id`, `kind`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_product_profiles` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `project_id` INTEGER NOT NULL,
    `knowledge_base_id` INTEGER NOT NULL,
    `sku_name` VARCHAR(120) NOT NULL,
    `category` VARCHAR(120) NOT NULL DEFAULT '',
    `spec` VARCHAR(300) NOT NULL DEFAULT '',
    `raw_material` TEXT NOT NULL,
    `process` TEXT NOT NULL,
    `flavor` TEXT NOT NULL,
    `brewing` TEXT NOT NULL,
    `storage` TEXT NOT NULL,
    `positioning` VARCHAR(300) NOT NULL DEFAULT '',
    `selling_points` TEXT NOT NULL,
    `price_range` VARCHAR(120) NOT NULL DEFAULT '',
    `service` TEXT NOT NULL,
    `images` JSON NOT NULL,
    `extra` JSON NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `geo_product_profiles_project_id_idx`(`project_id`),
    INDEX `geo_product_profiles_knowledge_base_id_idx`(`knowledge_base_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_channel_accounts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `owner_user_id` VARCHAR(64) NOT NULL,
    `enterprise_id` INTEGER NOT NULL DEFAULT 0,
    `enterprise_user_id` VARCHAR(64) NOT NULL DEFAULT '',
    `channel_code` VARCHAR(32) NOT NULL,
    `account_name` VARCHAR(120) NOT NULL,
    `account_handle` VARCHAR(200) NOT NULL DEFAULT '',
    `status` VARCHAR(16) NOT NULL DEFAULT 'BOUND',
    `bound_at` DATETIME(3) NULL,
    `last_verified_at` DATETIME(3) NULL,
    `note` VARCHAR(500) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `geo_channel_accounts_owner_user_id_channel_code_idx`(`owner_user_id`, `channel_code`),
    INDEX `geo_channel_accounts_enterprise_id_idx`(`enterprise_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_delivery_tasks` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `project_id` INTEGER NOT NULL,
    `question_id` INTEGER NOT NULL DEFAULT 0,
    `library_id` INTEGER NOT NULL DEFAULT 0,
    `name` VARCHAR(200) NOT NULL,
    `channel_codes` JSON NOT NULL,
    `enterprise_kb_id` INTEGER NOT NULL DEFAULT 0,
    `product_kb_id` INTEGER NOT NULL DEFAULT 0,
    `content_id` INTEGER NOT NULL DEFAULT 0,
    `schedule_type` VARCHAR(16) NOT NULL DEFAULT 'ONCE',
    `repeat_rule` JSON NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    `next_run_at` DATETIME(3) NULL,
    `last_run_at` DATETIME(3) NULL,
    `budget_limit` DOUBLE NOT NULL DEFAULT 0,
    `budget_used` DOUBLE NOT NULL DEFAULT 0,
    `auto_approve` INTEGER NOT NULL DEFAULT 0,
    `note` VARCHAR(500) NOT NULL DEFAULT '',
    `created_by` VARCHAR(64) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `geo_delivery_tasks_project_id_status_idx`(`project_id`, `status`),
    INDEX `geo_delivery_tasks_next_run_at_idx`(`next_run_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_delivery_runs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `task_id` INTEGER NOT NULL,
    `scheduled_at` DATETIME(3) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `estimated_cost` DOUBLE NOT NULL DEFAULT 0,
    `actual_cost` DOUBLE NOT NULL DEFAULT 0,
    `content_id` INTEGER NOT NULL DEFAULT 0,
    `error` VARCHAR(500) NOT NULL DEFAULT '',
    `started_at` DATETIME(3) NULL,
    `finished_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `geo_delivery_runs_task_id_scheduled_at_key`(`task_id`, `scheduled_at`),
    INDEX `geo_delivery_runs_task_id_status_idx`(`task_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_delivery_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `run_id` INTEGER NOT NULL,
    `task_id` INTEGER NOT NULL,
    `channel_code` VARCHAR(32) NOT NULL,
    `account_id` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `external_url` VARCHAR(1000) NOT NULL DEFAULT '',
    `error` VARCHAR(500) NOT NULL DEFAULT '',
    `published_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `geo_delivery_items_run_id_status_idx`(`run_id`, `status`),
    INDEX `geo_delivery_items_task_id_channel_code_idx`(`task_id`, `channel_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_contents` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `project_id` INTEGER NOT NULL,
    `task_id` INTEGER NOT NULL DEFAULT 0,
    `question_id` INTEGER NOT NULL DEFAULT 0,
    `title` VARCHAR(200) NOT NULL,
    `summary` VARCHAR(500) NOT NULL DEFAULT '',
    `body` LONGTEXT NOT NULL,
    `html` LONGTEXT NOT NULL,
    `citations` JSON NOT NULL,
    `model` VARCHAR(120) NOT NULL DEFAULT '',
    `prompt_version` VARCHAR(32) NOT NULL DEFAULT '',
    `status` VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    `created_by` VARCHAR(64) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `geo_contents_project_id_task_id_idx`(`project_id`, `task_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_task_scans` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `task_id` INTEGER NOT NULL,
    `project_id` INTEGER NOT NULL,
    `scheduled_at` DATETIME(3) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'DONE',
    `sample_count` INTEGER NOT NULL DEFAULT 0,
    `included_count` INTEGER NOT NULL DEFAULT 0,
    `mention_rate` DOUBLE NOT NULL DEFAULT 0,
    `cost` DOUBLE NOT NULL DEFAULT 0,
    `error` VARCHAR(500) NOT NULL DEFAULT '',
    `started_at` DATETIME(3) NULL,
    `finished_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `geo_task_scans_task_id_scheduled_at_key`(`task_id`, `scheduled_at`),
    INDEX `geo_task_scans_project_id_created_at_idx`(`project_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_task_scan_samples` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `scan_id` INTEGER NOT NULL,
    `platform` VARCHAR(32) NOT NULL,
    `question_id` INTEGER NOT NULL DEFAULT 0,
    `included` INTEGER NOT NULL DEFAULT 0,
    `excerpt` TEXT NOT NULL,
    `citation_genre` VARCHAR(16) NOT NULL DEFAULT '无',
    `citation_domains` VARCHAR(500) NOT NULL DEFAULT '',
    `model_version` VARCHAR(64) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `geo_task_scan_samples_scan_id_idx`(`scan_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_diagnoses` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `scope` VARCHAR(24) NOT NULL,
    `project_id` INTEGER NOT NULL,
    `task_id` INTEGER NOT NULL DEFAULT 0,
    `period_key` VARCHAR(64) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'DONE',
    `model` VARCHAR(120) NOT NULL DEFAULT '',
    `summary` TEXT NOT NULL,
    `suggestions` JSON NOT NULL,
    `evidence` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `geo_diagnoses_scope_project_id_task_id_period_key_key`(`scope`, `project_id`, `task_id`, `period_key`),
    INDEX `geo_diagnoses_project_id_created_at_idx`(`project_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `geo_metric_snapshots` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `project_id` INTEGER NOT NULL,
    `month` VARCHAR(7) NOT NULL,
    `platform` VARCHAR(32) NOT NULL,
    `total` INTEGER NOT NULL DEFAULT 0,
    `mentioned` INTEGER NOT NULL DEFAULT 0,
    `mention_rate` DOUBLE NOT NULL DEFAULT 0,
    `delivery_count` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `geo_metric_snapshots_project_id_month_platform_key`(`project_id`, `month`, `platform`),
    INDEX `geo_metric_snapshots_project_id_month_idx`(`project_id`, `month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

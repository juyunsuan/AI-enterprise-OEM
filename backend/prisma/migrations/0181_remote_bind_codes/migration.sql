-- Remote 设备绑定：一次性绑定码（一码一设备、10 分钟）
CREATE TABLE `remote_bind_codes` (
    `id` VARCHAR(64) NOT NULL,
    `user_id` VARCHAR(64) NOT NULL,
    `code_hash` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `roles` JSON NOT NULL DEFAULT (JSON_ARRAY()),
    `server_url` VARCHAR(300) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `consumed_at` DATETIME(3) NULL,
    `consumed_by` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `remote_bind_codes_code_hash_key`(`code_hash`),
    INDEX `remote_bind_codes_user_id_created_at_idx`(`user_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

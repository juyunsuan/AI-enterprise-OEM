CREATE TABLE `point_delegations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `grantor_user_id` VARCHAR(64) NOT NULL,
    `grantee_user_id` VARCHAR(64) NOT NULL,
    `limit_amount` DECIMAL(18, 4) NOT NULL,
    `used_amount` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    `expires_at` DATETIME(3) NULL,
    `note` VARCHAR(200) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    INDEX `point_delegations_grantee_status_expires_idx`(`grantee_user_id`, `status`, `expires_at`),
    INDEX `point_delegations_grantor_status_idx`(`grantor_user_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AWBotDSH 提建议：落库留档并同步到平台管理员 AI 客服
CREATE TABLE `app_suggestions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `user_id` VARCHAR(64) NOT NULL,
    `username` VARCHAR(64) NOT NULL DEFAULT '',
    `module` VARCHAR(80) NOT NULL,
    `content` TEXT NOT NULL,
    `client_request_id` VARCHAR(64) NULL,
    `desk_conversation_id` INTEGER NOT NULL DEFAULT 0,
    `sync_status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `sync_error` VARCHAR(500) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `app_suggestions_user_id_client_request_id_key`(`user_id`, `client_request_id`),
    INDEX `app_suggestions_sync_status_created_at_idx`(`sync_status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

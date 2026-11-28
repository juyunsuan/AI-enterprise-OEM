-- 数字资产虚拟文件夹：文件夹只做分组与分享，不复制字节；一个资产可进多个文件夹。
CREATE TABLE `content_asset_folders` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `owner_user_id` VARCHAR(64) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(300) NOT NULL DEFAULT '',
    `public_slug` VARCHAR(32) NULL,
    `public_enabled` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `content_asset_folders_owner_user_id_name_key`(`owner_user_id`, `name`),
    UNIQUE INDEX `content_asset_folders_public_slug_key`(`public_slug`),
    INDEX `content_asset_folders_owner_user_id_updated_at_idx`(`owner_user_id`, `updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `content_asset_folder_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `folder_id` INTEGER NOT NULL,
    `asset_id` VARCHAR(128) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `content_asset_folder_items_folder_id_asset_id_key`(`folder_id`, `asset_id`),
    INDEX `content_asset_folder_items_asset_id_idx`(`asset_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `content_asset_folder_items`
    ADD CONSTRAINT `content_asset_folder_items_folder_id_fkey`
    FOREIGN KEY (`folder_id`) REFERENCES `content_asset_folders`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

-- 授予对象：USER＝指定成员；ENTERPRISE / PROVIDER＝某组织全体在职人员可见。
CREATE TABLE `content_asset_folder_grants` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `folder_id` INTEGER NOT NULL,
    `grant_type` VARCHAR(16) NOT NULL,
    `target_id` VARCHAR(64) NOT NULL,
    `target_name` VARCHAR(200) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `content_asset_folder_grants_folder_id_grant_type_target_id_key`(`folder_id`, `grant_type`, `target_id`),
    INDEX `content_asset_folder_grants_grant_type_target_id_idx`(`grant_type`, `target_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `content_asset_folder_grants`
    ADD CONSTRAINT `content_asset_folder_grants_folder_id_fkey`
    FOREIGN KEY (`folder_id`) REFERENCES `content_asset_folders`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

-- 充值双币种（人民币 / 美元）+ Stripe 渠道 + 退款与支付事件日志。
-- 1) 充值订单增加币种、渠道引用、退款累计字段；交易号放长以容纳 Stripe payment_intent。
ALTER TABLE `recharge_orders`
    MODIFY COLUMN `transaction_id` VARCHAR(128) NULL,
    ADD COLUMN `currency` VARCHAR(8) NOT NULL DEFAULT 'CNY',
    ADD COLUMN `provider_ref` VARCHAR(128) NOT NULL DEFAULT '',
    ADD COLUMN `refunded_amount_minor` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `refunded_points_amount` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    ADD COLUMN `refunded_bonus_points_amount` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    ADD COLUMN `refund_status` VARCHAR(8) NOT NULL DEFAULT 'NONE';

CREATE INDEX `recharge_orders_channel_currency_created_at_idx`
    ON `recharge_orders`(`channel`, `currency`, `created_at`);

CREATE INDEX `recharge_orders_status_created_at_idx`
    ON `recharge_orders`(`status`, `created_at`);

-- 2) 支付与退款事件日志：审计用，不作为结算门闩。
CREATE TABLE `payment_event_logs` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `channel` VARCHAR(16) NOT NULL,
    `event_id` VARCHAR(191) NULL,
    `event_type` VARCHAR(64) NOT NULL,
    `order_no` VARCHAR(32) NOT NULL DEFAULT '',
    `user_id` VARCHAR(64) NOT NULL DEFAULT '',
    `result` VARCHAR(16) NOT NULL,
    `amount_minor` INTEGER NOT NULL DEFAULT 0,
    `currency` VARCHAR(8) NOT NULL DEFAULT '',
    `message` VARCHAR(500) NOT NULL DEFAULT '',
    `payload` JSON NULL,
    `client_ip` VARCHAR(64) NOT NULL DEFAULT '',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `payment_event_logs_event_id_key`(`event_id`),
    INDEX `payment_event_logs_order_no_created_at_idx`(`order_no`, `created_at`),
    INDEX `payment_event_logs_channel_result_created_at_idx`(`channel`, `result`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 3) 充值退款单：全额 / 部分退；按订单币种退款，按建单时锁定汇率冲回积分。
CREATE TABLE `recharge_refunds` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `refund_no` VARCHAR(32) NOT NULL,
    `order_id` INTEGER NOT NULL,
    `order_no` VARCHAR(32) NOT NULL,
    `user_id` VARCHAR(64) NOT NULL,
    `channel` VARCHAR(16) NOT NULL,
    `currency` VARCHAR(8) NOT NULL,
    `amount_minor` INTEGER NOT NULL,
    `points_amount` DECIMAL(18, 4) NOT NULL,
    `bonus_points_amount` DECIMAL(18, 4) NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'CREATED',
    `reason` VARCHAR(200) NOT NULL DEFAULT '',
    `provider_refund_id` VARCHAR(128) NULL,
    `provider_status` VARCHAR(32) NOT NULL DEFAULT '',
    `points_settled_at` DATETIME(3) NULL,
    `requested_by` VARCHAR(64) NOT NULL DEFAULT '',
    `reviewed_by` VARCHAR(64) NOT NULL DEFAULT '',
    `reviewed_at` DATETIME(3) NULL,
    `fail_reason` VARCHAR(500) NOT NULL DEFAULT '',
    `raw_payload` JSON NULL,
    `refunded_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    UNIQUE INDEX `recharge_refunds_refund_no_key`(`refund_no`),
    UNIQUE INDEX `recharge_refunds_provider_refund_id_key`(`provider_refund_id`),
    INDEX `recharge_refunds_order_no_created_at_idx`(`order_no`, `created_at`),
    INDEX `recharge_refunds_user_id_created_at_idx`(`user_id`, `created_at`),
    INDEX `recharge_refunds_status_created_at_idx`(`status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

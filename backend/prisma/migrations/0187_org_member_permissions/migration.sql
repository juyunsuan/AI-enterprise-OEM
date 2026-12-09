-- 企业成员功能权限：企业管理员给本企业非管理员成员分配可访问的功能模块。
-- NULL＝未启用限制（沿用全量）；数组＝只允许清单内模块（空数组＝全部关闭）。
ALTER TABLE `org_staff`
    ADD COLUMN `permission_scopes` JSON NULL;
-- 工作台新增「企业经营工具」子分组（CRM / BI / OA / OKR / AI客服 / HR / 项目管理 / 进销存）；
-- 「商务人脉」更名「商业圈」，专题大厅移入其下，「AI社交」更名「商业社交」。
-- 新库由 ensureSeed 按新种子插入；存量行在这里补分组、改父级与排序。标题带旧值条件，保留管理员自定义改名。
INSERT IGNORE INTO `feature_catalog`
  (`code`, `kind`, `parent_code`, `title`, `path`, `scope`, `protected`, `sort_order`)
VALUES
  ('enterprise-ops', 'GROUP', 'workbench', '企业经营工具', '', 'PLATFORM', 0, 75);

UPDATE `feature_catalog` SET `parent_code` = 'enterprise-ops', `sort_order` = 10 WHERE `code` = 'crm';
UPDATE `feature_catalog` SET `parent_code` = 'enterprise-ops', `sort_order` = 20 WHERE `code` = 'bi';
UPDATE `feature_catalog` SET `parent_code` = 'enterprise-ops', `sort_order` = 30 WHERE `code` = 'oa';
UPDATE `feature_catalog` SET `parent_code` = 'enterprise-ops', `sort_order` = 40 WHERE `code` = 'okr';
UPDATE `feature_catalog` SET `parent_code` = 'enterprise-ops', `sort_order` = 50 WHERE `code` = 'service-desk';
UPDATE `feature_catalog` SET `parent_code` = 'enterprise-ops', `sort_order` = 60 WHERE `code` = 'hrm';
UPDATE `feature_catalog` SET `parent_code` = 'enterprise-ops', `sort_order` = 70 WHERE `code` = 'project';
UPDATE `feature_catalog` SET `parent_code` = 'enterprise-ops', `sort_order` = 80 WHERE `code` = 'erp';

UPDATE `feature_catalog` SET `title` = '商业圈' WHERE `code` = 'networking' AND `title` = '商务人脉';
UPDATE `feature_catalog` SET `parent_code` = 'networking', `sort_order` = 10 WHERE `code` = 'question-hall';
UPDATE `feature_catalog` SET `parent_code` = 'networking', `sort_order` = 20 WHERE `code` = 'ai-social';
UPDATE `feature_catalog` SET `title` = '商业社交' WHERE `code` = 'ai-social' AND `title` = 'AI社交';
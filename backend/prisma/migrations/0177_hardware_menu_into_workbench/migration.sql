-- 智能硬件从「开放集成」下的四子菜单分组，收成「工作台」下的单个菜单（页内四个页签）。
-- 新库由 ensureSeed 直接按新种子插入；这里修正存量行并清掉已不存在的子菜单开关。
UPDATE `feature_catalog`
SET `kind` = 'MENU', `parent_code` = 'workbench', `title` = '智能硬件', `path` = '/hardware', `sort_order` = 200
WHERE `code` = 'hardware';
DELETE FROM `feature_catalog` WHERE `code` IN ('hardware-plaza', 'hardware-devices', 'hardware-mcp', 'hardware-api');
DELETE FROM `feature_toggles` WHERE `code` IN ('hardware-plaza', 'hardware-devices', 'hardware-mcp', 'hardware-api');

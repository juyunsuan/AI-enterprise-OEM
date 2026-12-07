/**
 * system_settings 里存放凭据/密文的键：通用后台设置接口不得整行返回。
 * 新增云厂商、支付、短信、邮件、微信等凭据时，必须在这里登记或使用专用掩码接口。
 */
const SENSITIVE_KEYS = new Set([
  'oss_credentials',
  'aipdd_platform_key',
  'qxy_credentials',
  'qxy_accounts',
  'account_smtp',
  'account_sms',
  'account_wechat',
  'publish_review',
  'wechat_mp_settings',
  'miniprogram_settings',
  'brand_mall_platform_settings',
  'card_shop_platform_settings',
  'onsite_platform_settings',
  'kuaidi_platform_settings',
  'errand_platform_settings',
  'health_platform_settings',
  'tool_launch_settings',
  'geo_site_settings',
]);

export function isSensitiveSettingKey(key: string): boolean {
  const name = String(key || '').trim();
  if (!name) return false;
  if (SENSITIVE_KEYS.has(name)) return true;
  return /(secret|password|passwd|token|credential|private[-_]?key|cipher)/i.test(
    name,
  );
}

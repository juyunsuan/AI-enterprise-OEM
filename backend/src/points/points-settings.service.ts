import { PrismaService } from '../prisma/prisma.service';
import { AccountCrypto } from '../account/account-crypto';
import { BusinessException } from '../common/business.exception';
import { ErrorCode } from '../common/error-code';

/** 敏感键：落库前 AES-256-GCM 加密（复用账户域同源密钥），任何接口永不回显明文。 */
const SECRET_KEYS = new Set([
  'wx_apiv3_key',
  'wx_serial',
  'wx_private_key',
  'stripe_secret_key',
  'stripe_webhook_secret',
]);

/** 档位上限：与后台编辑器的可维护范围一致。 */
const TIER_LIMIT = 12;

function textValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '';
}

export interface RechargeTier {
  cents: number;
  bonusPercent: number;
}

export type PaymentCurrency = 'CNY' | 'USD';
export type StripeMode = '' | 'test' | 'live';

/** 积分与计费的全量可配参数：赚分/花分的具体数量都从这里出，管理员在后台随意改。 */
export interface PointsSettings {
  /** 默认展示币种（只影响充值页初始展示与文案，不锁死渠道）。 */
  currency: PaymentCurrency;
  /** 人民币汇率：1 元 = N 积分（只影响新订单，永不追溯已充积分）。 */
  rate: number;
  /** 美元汇率：1 美元 = N 积分；0 = 未配置，美元渠道不可下单。 */
  rateUsd: number;
  rechargeMinCents: number;
  rechargeMinCentsUsd: number;
  /** 程序不预置档位：未配置时为空数组，用户只能自定义金额。 */
  rechargeTiers: RechargeTier[];
  rechargeTiersUsd: RechargeTier[];
  /** 每人最多待支付充值订单数。 */
  rechargePendingLimit: number;
  /** 新用户注册赠分（0 = 关闭）。 */
  signupBonus: number;
  /** 邀请奖励：使用邀请码注册的被邀人所得（0 = 关闭，与注册赠分叠加）。 */
  inviteeRewardSignup: number;
  /** 邀请奖励：被邀人注册成功，邀请人所得（0 = 关闭）。 */
  inviteRewardSignup: number;
  /** 邀请奖励：被邀人每笔充值实付积分的百分比，给邀请人（0 = 关闭）。 */
  inviteRechargePercent: number;
  /** 每个被邀请人累计可得的充值返奖上限。 */
  inviteRechargeCap: number;
  /** 每个邀请人每日可得邀请奖励的人头上限（防刷）。 */
  inviteDailyCount: number;
  /** 全站奖励类日发放预算帽（0 = 不限）。 */
  rewardDailyCap: number;
  transferEnabled: boolean;
  transferMin: number;
  transferDailyCount: number;
  transferDailyPoints: number;
  /** 赠送手续费率（百分比，默认 0，预留防套利）。 */
  transferFeePercent: number;
  /** 欠费宽限天数：宽限内资产只读不可新增，永不自动删除。 */
  arrearsGraceDays: number;
  /** 微信支付五项是否配齐（配齐才允许下单）。 */
  wechatConfigured: boolean;
  /** 微信渠道开放开关（关闭只停新下单，存量订单仍可结算 / 退款）。 */
  wechatEnabled: boolean;
  wechatNotifyUrl: string;
  wechatRefundNotifyUrl: string;
  wechatAppId: string;
  wechatMchId: string;
  /** Stripe 凭据是否配齐（Secret Key + Webhook Secret）。 */
  stripeConfigured: boolean;
  stripeEnabled: boolean;
  stripeMode: StripeMode;
  stripePublishableKey: string;
  stripeSuccessUrl: string;
  stripeCancelUrl: string;
  stripePromotionCodes: boolean;
  /** 退款总开关：为 false 时用户端不显示任何退款入口。 */
  refundEnabled: boolean;
  refundWindowDays: number;
  refundMaxPercent: number;
  refundMinCents: number;
  refundNeedReview: boolean;
  refundAllowNegative: boolean;
}

/**
 * 积分设置：point_settings 键值表 + 代码内默认值。
 * 敏感键密文入库；管理端视图对密文键只回「已配置」布尔与模式，绝不回显明文。
 * 档位不预置默认值：库中没有就返回空数组，用户只能自定义金额。
 */
export class PointsSettingsService {
  /** 微信配置键（写接口单独走加密分支）。 */
  static readonly WECHAT_KEYS = [
    'wx_appid',
    'wx_mchid',
    'wx_apiv3_key',
    'wx_serial',
    'wx_private_key',
    'wx_notify_url',
    'wx_refund_notify_url',
  ] as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: AccountCrypto,
  ) {}

  private async raw(key: string): Promise<string> {
    const row = await this.prisma.pointSetting.findUnique({ where: { key } });
    return row?.value ?? '';
  }

  /** 密文键解密；历史明文值原样返回（迁移容错）。 */
  private async secret(key: string): Promise<string> {
    const value = await this.raw(key);
    if (!value) return '';
    try {
      return this.crypto.decrypt(value);
    } catch {
      return value;
    }
  }

  private num(cache: Map<string, string>, key: string, fallback: number) {
    const parsed = Number(cache.get(key) ?? '');
    return Number.isFinite(parsed) && cache.has(key) ? parsed : fallback;
  }

  private bool(cache: Map<string, string>, key: string, fallback: boolean) {
    if (!cache.has(key)) return fallback;
    const value = String(cache.get(key) ?? '')
      .trim()
      .toLowerCase();
    return value === '1' || value === 'true';
  }

  /** 读取档位：损坏 / 缺失一律空数组，不回落到代码默认档。 */
  private parseTiers(raw: string): RechargeTier[] {
    if (!raw) return [];
    try {
      const stored = JSON.parse(raw) as unknown;
      if (!Array.isArray(stored)) return [];
      const seen = new Set<number>();
      const out: RechargeTier[] = [];
      for (const item of stored) {
        if (!item || typeof item !== 'object') continue;
        const cents = Number((item as { cents?: unknown }).cents);
        const bonusPercent = Number(
          (item as { bonusPercent?: unknown }).bonusPercent ?? 0,
        );
        if (!Number.isInteger(cents) || cents <= 0) continue;
        if (!Number.isFinite(bonusPercent)) continue;
        if (bonusPercent < 0 || bonusPercent > 100) continue;
        if (seen.has(cents)) continue;
        seen.add(cents);
        out.push({ cents, bonusPercent });
        if (out.length >= TIER_LIMIT) break;
      }
      return out.sort((a, b) => a.cents - b.cents);
    } catch {
      return [];
    }
  }

  /** 保存前严格校验档位：允许空数组（0 档），最多 12 档，金额唯一。 */
  private normalizeTiers(input: unknown): RechargeTier[] {
    if (!Array.isArray(input)) {
      throw new BusinessException(ErrorCode.BAD_REQUEST, '充值档位必须是数组');
    }
    if (input.length > TIER_LIMIT) {
      throw new BusinessException(
        ErrorCode.BAD_REQUEST,
        `充值档位最多 ${TIER_LIMIT} 档`,
      );
    }
    const seen = new Set<number>();
    const out = input.map((item) => {
      if (!item || typeof item !== 'object') {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '充值档位格式不正确',
        );
      }
      const cents = Number((item as { cents?: unknown }).cents);
      const bonusPercent = Number(
        (item as { bonusPercent?: unknown }).bonusPercent ?? 0,
      );
      if (!Number.isInteger(cents) || cents <= 0) {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '充值档位金额必须是大于 0 的整数（最小货币单位）',
        );
      }
      if (seen.has(cents)) {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '充值档位金额不能重复',
        );
      }
      if (
        !Number.isFinite(bonusPercent) ||
        bonusPercent < 0 ||
        bonusPercent > 100
      ) {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          '充值档位赠送比例必须在 0–100 之间',
        );
      }
      seen.add(cents);
      return { cents, bonusPercent };
    });
    return out.sort((a, b) => a.cents - b.cents);
  }

  private stripeModeOf(key: string): StripeMode {
    if (/^(sk|rk)_live_/.test(key)) return 'live';
    if (/^(sk|rk)_test_/.test(key)) return 'test';
    return '';
  }

  async view(): Promise<PointsSettings> {
    const rows = await this.prisma.pointSetting.findMany();
    const cache = new Map(rows.map((row) => [row.key, row.value]));
    const text = (key: string, fallback = '') =>
      cache.has(key) ? String(cache.get(key) ?? '') : fallback;
    const wechatConfigured = Boolean(
      text('wx_appid') &&
      text('wx_mchid') &&
      (await this.raw('wx_apiv3_key')) &&
      (await this.raw('wx_serial')) &&
      (await this.raw('wx_private_key')),
    );
    const stripeSecret = await this.secret('stripe_secret_key');
    const stripeWebhookSecret = await this.secret('stripe_webhook_secret');
    const currency: PaymentCurrency =
      text('currency', 'CNY').toUpperCase() === 'USD' ? 'USD' : 'CNY';
    return {
      currency,
      rate: this.num(cache, 'rate', 10),
      rateUsd: this.num(cache, 'rate_usd', 0),
      rechargeMinCents: this.num(cache, 'recharge_min_cents', 100),
      rechargeMinCentsUsd: this.num(cache, 'recharge_min_cents_usd', 500),
      rechargeTiers: this.parseTiers(text('recharge_tiers')),
      rechargeTiersUsd: this.parseTiers(text('recharge_tiers_usd')),
      rechargePendingLimit: this.num(cache, 'recharge_pending_limit', 5),
      signupBonus: this.num(cache, 'signup_bonus', 50),
      inviteeRewardSignup: this.num(cache, 'invitee_reward_signup', 0),
      inviteRewardSignup: this.num(cache, 'invite_reward_signup', 100),
      inviteRechargePercent: this.num(cache, 'invite_recharge_percent', 5),
      inviteRechargeCap: this.num(cache, 'invite_recharge_cap', 500),
      inviteDailyCount: this.num(cache, 'invite_daily_count', 20),
      rewardDailyCap: this.num(cache, 'reward_daily_cap', 50000),
      transferEnabled: this.bool(cache, 'transfer_enabled', true),
      transferMin: this.num(cache, 'transfer_min', 1),
      transferDailyCount: this.num(cache, 'transfer_daily_count', 20),
      transferDailyPoints: this.num(cache, 'transfer_daily_points', 1000),
      transferFeePercent: this.num(cache, 'transfer_fee_percent', 0),
      arrearsGraceDays: this.num(cache, 'arrears_grace_days', 7),
      wechatConfigured,
      wechatEnabled: this.bool(cache, 'wechat_enabled', true),
      wechatNotifyUrl: text('wx_notify_url'),
      wechatRefundNotifyUrl: text('wx_refund_notify_url'),
      wechatAppId: text('wx_appid'),
      wechatMchId: text('wx_mchid'),
      stripeConfigured: Boolean(stripeSecret && stripeWebhookSecret),
      stripeEnabled: this.bool(cache, 'stripe_enabled', false),
      stripeMode: this.stripeModeOf(stripeSecret),
      stripePublishableKey: text('stripe_publishable_key'),
      stripeSuccessUrl: text('stripe_success_url'),
      stripeCancelUrl: text('stripe_cancel_url'),
      stripePromotionCodes: this.bool(cache, 'stripe_promotion_codes', false),
      refundEnabled: this.bool(cache, 'refund_enabled', false),
      refundWindowDays: this.num(cache, 'refund_window_days', 7),
      refundMaxPercent: this.num(cache, 'refund_max_percent', 100),
      refundMinCents: this.num(cache, 'refund_min_cents', 1),
      refundNeedReview: this.bool(cache, 'refund_need_review', false),
      refundAllowNegative: this.bool(cache, 'refund_allow_negative', false),
    };
  }

  /** 管理端保存（不含渠道敏感键）：只收白名单键，数值 / 布尔 / 档位统一归一化。 */
  async save(body: Partial<Record<string, unknown>>) {
    const allowed = [
      'currency',
      'rate',
      'rate_usd',
      'recharge_min_cents',
      'recharge_min_cents_usd',
      'recharge_tiers',
      'recharge_tiers_usd',
      'recharge_pending_limit',
      'signup_bonus',
      'invitee_reward_signup',
      'invite_reward_signup',
      'invite_recharge_percent',
      'invite_recharge_cap',
      'invite_daily_count',
      'reward_daily_cap',
      'transfer_enabled',
      'transfer_min',
      'transfer_daily_count',
      'transfer_daily_points',
      'transfer_fee_percent',
      'arrears_grace_days',
      'wechat_enabled',
      'stripe_enabled',
      'stripe_promotion_codes',
      'refund_enabled',
      'refund_window_days',
      'refund_max_percent',
      'refund_min_cents',
      'refund_need_review',
      'refund_allow_negative',
    ];
    const booleanKeys = new Set([
      'transfer_enabled',
      'wechat_enabled',
      'stripe_enabled',
      'stripe_promotion_codes',
      'refund_enabled',
      'refund_need_review',
      'refund_allow_negative',
    ]);
    const numericRules: Record<
      string,
      { label: string; min: number; max?: number; integer?: boolean }
    > = {
      rate: { label: '人民币积分汇率', min: 0 },
      rate_usd: { label: '美元积分汇率', min: 0 },
      recharge_min_cents: { label: '人民币最低充值', min: 1, integer: true },
      recharge_min_cents_usd: {
        label: '美元最低充值',
        min: 50,
        integer: true,
      },
      recharge_pending_limit: {
        label: '待支付订单上限',
        min: 1,
        max: 50,
        integer: true,
      },
      signup_bonus: { label: '注册赠分', min: 0 },
      invitee_reward_signup: { label: '被邀请人注册奖励', min: 0 },
      invite_reward_signup: { label: '邀请注册奖励', min: 0 },
      invite_recharge_percent: { label: '邀请充值奖励比例', min: 0, max: 100 },
      invite_recharge_cap: { label: '邀请充值奖励每人累计上限', min: 0 },
      invite_daily_count: {
        label: '邀请奖励每日人数上限',
        min: 0,
        integer: true,
      },
      reward_daily_cap: { label: '奖励日预算帽', min: 0 },
      transfer_min: { label: '赠送下限', min: 0 },
      transfer_daily_count: { label: '赠送每日笔数', min: 0, integer: true },
      transfer_daily_points: { label: '赠送每日积分上限', min: 0 },
      transfer_fee_percent: { label: '赠送手续费率', min: 0, max: 100 },
      arrears_grace_days: { label: '欠费宽限天数', min: 0, integer: true },
      refund_window_days: {
        label: '退款窗口天数',
        min: 0,
        max: 3650,
        integer: true,
      },
      refund_max_percent: {
        label: '累计最多可退比例',
        min: 1,
        max: 100,
        integer: true,
      },
      refund_min_cents: { label: '单次最低退款金额', min: 1, integer: true },
    };
    for (const key of allowed) {
      if (body[key] === undefined) continue;
      let value: string;
      if (key === 'currency') {
        const currency = textValue(body[key]).toUpperCase();
        if (currency !== 'CNY' && currency !== 'USD') {
          throw new BusinessException(
            ErrorCode.BAD_REQUEST,
            '默认币种只能是人民币或美元',
          );
        }
        value = currency;
      } else if (key === 'recharge_tiers' || key === 'recharge_tiers_usd') {
        value = JSON.stringify(this.normalizeTiers(body[key]));
      } else if (booleanKeys.has(key)) {
        const raw = body[key];
        value =
          raw === true ||
          raw === 1 ||
          raw === '1' ||
          (typeof raw === 'string' && raw.toLowerCase() === 'true')
            ? '1'
            : '0';
      } else if (numericRules[key]) {
        const rule = numericRules[key];
        const parsed = Number(body[key]);
        if (
          !Number.isFinite(parsed) ||
          parsed < rule.min ||
          (rule.max !== undefined && parsed > rule.max) ||
          (rule.integer && !Number.isInteger(parsed))
        ) {
          throw new BusinessException(
            ErrorCode.BAD_REQUEST,
            `${rule.label}取值不合法`,
          );
        }
        value = String(parsed);
      } else {
        value = textValue(body[key]).trim();
      }
      await this.prisma.pointSetting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
    }
    return this.view();
  }

  /** 微信支付配置保存：空串=清除、不传=保持；私钥等敏感键密文入库。 */
  async saveWechatConfig(input: {
    appId?: string;
    mchId?: string;
    apiv3Key?: string;
    certSerial?: string;
    privateKey?: string;
    notifyUrl?: string;
    refundNotifyUrl?: string;
  }) {
    const pairs: [string, string | undefined][] = [
      ['wx_appid', input.appId],
      ['wx_mchid', input.mchId],
      ['wx_apiv3_key', input.apiv3Key],
      ['wx_serial', input.certSerial],
      ['wx_private_key', input.privateKey],
      ['wx_notify_url', input.notifyUrl],
      ['wx_refund_notify_url', input.refundNotifyUrl],
    ];
    for (const [key, value] of pairs) {
      if (value === undefined) continue;
      const trimmed = String(value).trim();
      const stored =
        SECRET_KEYS.has(key) && trimmed
          ? this.crypto.encrypt(trimmed)
          : trimmed;
      await this.prisma.pointSetting.upsert({
        where: { key },
        create: { key, value: stored },
        update: { value: stored },
      });
    }
    return this.view();
  }

  /** Stripe 配置保存：密钥留空 = 保持不变；传空串 = 清除。 */
  async saveStripeConfig(input: {
    secretKey?: string;
    webhookSecret?: string;
    publishableKey?: string;
    successUrl?: string;
    cancelUrl?: string;
    promotionCodes?: boolean;
  }) {
    const pairs: [string, string | undefined][] = [
      ['stripe_secret_key', input.secretKey],
      ['stripe_webhook_secret', input.webhookSecret],
      ['stripe_publishable_key', input.publishableKey],
      ['stripe_success_url', input.successUrl],
      ['stripe_cancel_url', input.cancelUrl],
    ];
    for (const [key, value] of pairs) {
      if (value === undefined) continue;
      const trimmed = String(value).trim();
      if (
        (key === 'stripe_success_url' || key === 'stripe_cancel_url') &&
        trimmed &&
        !/^https?:\/\//i.test(trimmed)
      ) {
        throw new BusinessException(
          ErrorCode.BAD_REQUEST,
          'Stripe 回跳地址必须是 http(s) 地址',
        );
      }
      const stored =
        SECRET_KEYS.has(key) && trimmed
          ? this.crypto.encrypt(trimmed)
          : trimmed;
      await this.prisma.pointSetting.upsert({
        where: { key },
        create: { key, value: stored },
        update: { value: stored },
      });
    }
    if (input.promotionCodes !== undefined) {
      const value = input.promotionCodes ? '1' : '0';
      await this.prisma.pointSetting.upsert({
        where: { key: 'stripe_promotion_codes' },
        create: { key: 'stripe_promotion_codes', value },
        update: { value },
      });
    }
    return this.view();
  }

  /** 解密后的微信商户参数（仅支付客户端内部使用，绝不回显）。 */
  async wechatCredentials() {
    const appId = await this.raw('wx_appid');
    const mchId = await this.raw('wx_mchid');
    const apiv3Key = await this.secret('wx_apiv3_key');
    const certSerial = await this.secret('wx_serial');
    const privateKey = await this.secret('wx_private_key');
    const notifyUrl = await this.raw('wx_notify_url');
    const refundNotifyUrl = await this.raw('wx_refund_notify_url');
    const configured = Boolean(
      appId && mchId && apiv3Key && certSerial && privateKey,
    );
    return {
      appId,
      mchId,
      apiv3Key,
      certSerial,
      privateKey,
      notifyUrl,
      refundNotifyUrl,
      configured,
    };
  }

  /** 解密后的 Stripe 参数（仅支付客户端内部使用，绝不回显）。 */
  async stripeCredentials() {
    const secretKey = await this.secret('stripe_secret_key');
    const webhookSecret = await this.secret('stripe_webhook_secret');
    const publishableKey = await this.raw('stripe_publishable_key');
    const successUrl = await this.raw('stripe_success_url');
    const cancelUrl = await this.raw('stripe_cancel_url');
    const promotionCodes = (await this.raw('stripe_promotion_codes')) === '1';
    return {
      secretKey,
      webhookSecret,
      publishableKey,
      successUrl,
      cancelUrl,
      promotionCodes,
      configured: Boolean(secretKey && webhookSecret),
      mode: this.stripeModeOf(secretKey),
    };
  }

  /** 管理端配置变更审计（只记字段名 / 动作，不记密钥值）。 */
  async audit(adminId: string, action: string, detail: string) {
    await this.prisma.auditLog.create({
      data: { userId: adminId, action, detail: detail.slice(0, 500) },
    });
  }

  /** 定时任务幂等标记（如「今天已跑过日批」），复用键值表。 */
  async flag(key: string) {
    return this.raw(key);
  }

  async setFlag(key: string, value: string) {
    await this.prisma.pointSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }
}

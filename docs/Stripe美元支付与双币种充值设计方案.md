# Stripe 美元支付与双币种充值设计方案

> 状态：已实施；本地开发库已迁移，Stripe 真机联调待配置密钥。
> 范围：积分中心「充值」链路——用户充值、后台支付渠道配置、充值订单与日志。
> 参考实现：`new-api-main.zip`（以下简称 new-api）的 Stripe Checkout 集成。

---

## 1. 结论与业务口径

1. 全站记账币种是**积分**：算力、AI、存储等一切消费都用积分结算；人民币与美元只是「购买积分」的两种支付币种。
2. 充值币种从「单一人民币」升级为「人民币 + 美元」双币种。币种按**订单**落库，不按用户或站点全局锁死。
3. 管理员的「币种设置」是充值页**默认展示币种**（默认人民币），决定充值页初始展示哪种货币、以及文案里的主币种；它不是二选一开关。
4. 微信只收人民币，Stripe 只收美元。两个渠道各有独立的「开放 / 关闭」开关，可只开一个，也可同时开。
5. 人民币与积分、美元与积分各自形成汇率关系：1 元 = N 积分、1 美元 = M 积分，两套汇率独立设置、互不换算；国际站已有的多报价货币不受影响，小程序商城仍只支持人民币。下单瞬间把「币种 + 汇率 + 到账积分」锁进订单，之后管理员改汇率不追溯已建订单。
6. 增加退款能力（支持全额退与部分退）。**后台先开放退款开关，用户端才显示退款入口**；退款金额与积分冲回按订单币种与当时锁定的汇率计算。
7. 增加后台对账视图：按日期、渠道、币种汇总实收、退款、净收、发放积分、冲回积分，并列出异常（已支付未入账、退款成功未冲回、失败事件等）。
8. 无论走哪个渠道，都留完整记录：
   - `recharge_orders`：统一充值记录（金额、币种、渠道、汇率快照、到账积分、状态、渠道交易号、已退金额）；
   - `point_transactions`：积分流水（本金、赠送、退款冲回分别成条，幂等键唯一）；
   - `recharge_refunds`（新增）：退款单（全额 / 部分退、渠道退款单号、积分冲回、审核与状态）；
   - `payment_event_logs`（新增）：支付与退款事件日志（下单、回调验签、忽略、入账、退款、失败、查单兜底）；
   - `audit_logs`：管理员改支付配置、开关渠道、审核退款的操作审计。
   另加结构化运行日志（`Logger`），用于线上排障。
9. Stripe 的接入主链路照搬 new-api：**Checkout Session → 本地先落待支付订单 → Webhook 验签 → 幂等入账 → 主动查单 / 过期兜底**。计价方式不照搬：new-api 用固定 `Price ID × 数量`，本站充值支持任意金额与档位，改用 `price_data` 内联金额。
10. 每人最多 5 笔待支付充值订单，防止刷收银台会话。

### 1.1 已确认口径

1. 全站币种是积分；人民币与美元只用于购买积分，不用法币直接结算算力等消费。
2. 美元与积分、人民币与积分各自形成汇率关系，互相不干扰；不做 USD→CNY 的汇率兑换。
3. 国际站支持多种报价货币，本期不动；小程序商城只支持人民币，Stripe 仅在 Web 端生效。
4. 退款含部分退；后台开放退款能力后，用户端才可使用。
5. 增加对账视图；待支付订单上限 5 笔。
6. Stripe 账户与密钥由你自行提供/配置，开发交付后台配置与测试连接能力即可。
7. 人民币与美元的档位都不在程序内预置，由平台管理员在后台自行新增 / 编辑 / 删除；允许 0 档（此时用户只能自定义金额）。

---

## 2. 参考实现拆解（new-api）

### 2.1 服务端链路

关键文件：

- `controller/topup_stripe.go`：下单、回调、查单、生成 Checkout 链接、额度计算；
- `setting/payment_stripe.go`：Stripe 配置项（Secret Key / Webhook Secret / Price ID / 单价 / 最低充值 / 是否允许优惠码）；
- `controller/payment_webhook_availability.go`：渠道可用性判定；
- `controller/topup.go`：把 Stripe 渠道并入支付方式列表；
- `router/api-router.go`：`POST /api/stripe/webhook`（匿名）与 `/api/stripe/pay`（登录态）。

流程：

1. **先校验渠道可用**：Secret Key、Webhook Secret、Price ID 三者齐全才允许下单与接收回调。
2. **本地先建待支付订单**（`TopUp`，状态 pending，`TradeNo` 为唯一引用号），再创建 Stripe Checkout Session；Session 的 `client_reference_id` 就是本地订单号。
3. **把用户重定向到 Stripe 托管收银台**；成功 / 取消地址默认回钱包页，也允许传自定义地址，但要过可信域名白名单。
4. **Webhook 验签**后只认 `checkout.session.completed`（且 `status=complete`、`payment_status=paid`）、异步支付成功 / 失败、Session 过期四类事件；验签失败直接 4xx。
5. **入账幂等**：按订单号加锁 → 若命中订阅单先走订阅结算 → 否则用本地订单号幂等入账；过期事件只把 pending 单置 expired，已支付单绝不降级。
6. **兜底**：前端可查单；后台任务扫描超时 pending 单。

### 2.2 值得照搬的机制

- 本地订单先落库，支付平台只做跳转；到账以服务端回调 / 查单为准，前端回跳参数不参与入账。
- `client_reference_id` 与本地订单号一一对应。
- Webhook 原始报文验签（容忍 Stripe 版本差异），验签失败拒绝。
- 回调处理按订单加锁 + 幂等；已支付状态不可被后到的失败 / 过期事件覆盖。
- 异步支付方式单独处理（`async_payment_succeeded` / `async_payment_failed`），不只监听 completed。
- 渠道可用性集中判定，配置不全时前后端一致地不可下单。

### 2.3 不照搬的部分

| new-api 做法 | 本站处理 | 原因 |
|---|---|---|
| 固定 `Price ID`，金额 = 单价 × 数量 | Checkout Session 用 `price_data` 内联金额，`quantity=1` | 本站支持任意金额与多档位，固定 Price 无法表达自定义金额 |
| 订阅支付（subscription mode） | 不做 | 本次只做积分充值 |
| 配置存全局 OptionMap | 存 `point_settings` 键值表 | 与本站现有配置体系一致 |
| 全局单一币种 | 订单级币种 + 双套汇率与档位 | 满足双币种与双渠道并存 |
| 渠道关闭后 Webhook 也拒绝 | 仅「未配置密钥」时拒绝；仅关开关时仍结算存量订单 | 已扣款订单不能因开关关闭而丢积分 |
| 用户可传自定义成功 / 取消地址 | 服务端按站点域名生成，不收用户地址 | 避免开放重定向 |

---

## 3. 本站现状（改造落点）

| 能力 | 现状 | 落点 |
|---|---|---|
| 充值订单模型 | `amountCents`、`rateAmount`、`pointsAmount`、`bonusPointsAmount`、`channel`（默认 WECHAT）、`status`、`transactionId` 唯一 | `backend/prisma/schema.prisma:7645` |
| 积分流水 | `point_transactions.idempotency_key` 唯一，结算可重入 | `backend/prisma/schema.prisma:7616` |
| 配置 | `point_settings` 键值；微信 5 项敏感键密文入库 | `backend/src/points/points-settings.service.ts:5`、`:180` |
| 充值档位 | 代码内预置 5 档（¥10/50/100/300/500），库中没有时回落默认 | `backend/src/points/points-settings.service.ts:91` |
| 微信下单 / 回调 / 查单 / 关单 | Native 与 H5；回调验签解密；`settle` 幂等入账；`query` 主动补单；`closeExpired` 日批关单 | `backend/src/points/recharge.service.ts:41`、`:151`、`:173`、`:281`、`:406` |
| 公开回调 | `POST /api/pay/wechat/notify`，按微信规范应答 | `backend/src/points/points.routes.ts:355` |
| 后台配置 | 「积分与充值」多页签：计费设置 / 微信支付 / 充值订单等 | `frontend/src/app/admin/_components/points-tab.tsx:90` |
| 用户充值页 | 档位 + 自定义金额 + 微信 Native/H5，金额格式化固定人民币 | `frontend/src/app/points/page.tsx:344` |
| 前端 API | 本地接口封装（未进 contracts 生成表） | `frontend/src/api/points.ts` |
| 退款 | 微信客户端已有 `refund` / `refundQuery`（同步只认 SUCCESS），但积分充值没有退款单、退款入口与 Stripe 退款能力 | `backend/src/points/wechat-pay.client.ts:322`、`:378` |
| 对账 | 后台只有充值订单列表，没有按渠道 / 币种汇总与异常核对 | `frontend/src/app/admin/_components/points-tab.tsx:1079` |
| 站点域名 | `resolveSiteUrl` / `joinSiteUrl` | `backend/src/common/site-url.ts` |
| 出站网络 | 必须走 `httpRequest` 统一出口 | `backend/src/http/transport.ts`、`docs/dev-kit/rules/network.md` |
| 服务装配 | 积分域在 `services.ts` 单点构造 | `backend/src/http/services.ts:3757` |

现状的 `settle(txn, raw)` 只认微信交易结构；`query` 与 `closeExpired` 也只走向微信。双渠道需要把「结算」抽成渠道无关的统一入口。

---

## 4. 目标设计

### 4.1 渠道与币种矩阵

| 渠道 | 币种 | 开关键 | 凭据 | 用户交互 |
|---|---|---|---|---|
| 微信支付 | CNY | `wechat_enabled` | AppID / 商户号 / APIv3 密钥 / 证书序列号 / 商户私钥 | Native 扫码、H5 跳转 |
| Stripe | USD | `stripe_enabled` | Secret Key / Webhook Secret（可选 Publishable Key） | 跳转 Stripe 托管收银台，成功后回站内 |

规则：

- 渠道可下单 = 开关打开 **且** 凭据配齐 **且** 该币种汇率大于 0。
- 后台「默认币种」若对应渠道不可用，前端自动回落到另一个可用币种，并在后台提示配置缺口；不阻断充值主链路。
- 只展示可用币种；只剩一个币种时不渲染币种切换控件。
- 小程序商城只支持人民币：Stripe 入口只在 Web 充值页出现，小程序端不接入 Stripe，现有微信链路不变。
- 国际站已有的多报价货币保持现状，不与积分充值汇率联动；本期只改积分充值。

### 4.2 配置项（`point_settings`）

| 键 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `currency` | CNY / USD | `CNY` | 默认展示币种 |
| `rate` | 数字 | `10` | 1 元 = N 积分（沿用） |
| `recharge_min_cents` | 整数 | `100` | 人民币最低充值（分） |
| `recharge_tiers` | JSON | 空数组 | 人民币档位 `[{cents,bonusPercent}]`；**程序不预置，完全由管理员在后台增删改** |
| `rate_usd` | 数字 | `0` | 1 美元 = N 积分；管理员按当前美元汇率折算后填入（例：1 USD≈7.2 CNY、人民币 1 元=10 积分 → 美元价约 72 积分/美元）；系统运行期不做自动换算。**0 表示未配置，美元渠道不可下单**（具体数值由运营确认） |
| `recharge_min_cents_usd` | 整数 | `500` | 美元最低充值（美分，建议 $5，可改；不得低于 Stripe 最低 $0.50） |
| `recharge_tiers_usd` | JSON | 空数组 | 美元档位，结构与人民币一致；**程序不预置，完全由管理员在后台增删改**；为空时只能自定义金额 |
| `recharge_pending_limit` | 整数 | `5` | 每人最多待支付充值订单数 |
| `wechat_enabled` | 0/1 | `1` | 沿用现状：已配微信即可用 |
| `stripe_enabled` | 0/1 | `0` | 新渠道默认关闭 |
| `stripe_secret_key` | 密文 | 空 | `sk_live_` / `sk_test_` / `rk_` |
| `stripe_webhook_secret` | 密文 | 空 | `whsec_` |
| `stripe_publishable_key` | 明文 | 空 | 可选；托管收银台不需要，留作后续内嵌组件 |
| `stripe_success_url` | 明文 | 空 | 空则服务端用站点域名拼 `/points?tab=recharge&orderNo=...&paid=1` |
| `stripe_cancel_url` | 明文 | 空 | 空则拼 `...&canceled=1` |
| `stripe_promotion_codes` | 0/1 | `0` | 是否允许用户在 Stripe 收银台填优惠码（对应 `allow_promotion_codes`） |
| `refund_enabled` | 0/1 | `0` | **退款总开关**；为 0 时用户端不显示任何退款入口 |
| `refund_window_days` | 整数 | `7` | 支付成功后 N 天内可申请；`0` = 不限（建议 7 天，可改） |
| `refund_max_percent` | 整数 | `100` | 单笔订单累计最多可退比例（100 = 可全退；50 = 最多退一半） |
| `refund_min_cents` | 整数 | `1` | 单次退款最低金额（订单币种最小单位） |
| `refund_need_review` | 0/1 | `0` | `1` = 用户提交后进入待审，管理员审核通过才发起渠道退款；`0` = 提交即发起 |
| `refund_allow_negative` | 0/1 | `0` | 积分不足时是否仍允许退款：`0` = 按当前余额计算最大可退金额；`1` = 允许退款并把账户置欠费（负余额） |
| `wx_refund_notify_url` | 明文 | 空 | 微信退款回调地址；空则用站点域名 + `/api/pay/wechat/refund-notify` |

敏感键加入 `SECRET_KEYS`，复用 `AccountCrypto` AES-256-GCM 加密；管理端只回「已配置」与模式（测试 / 生产），永不回显密钥。

`stripeConfigured = secretKey && webhookSecret`。密钥模式由前缀判定：`sk_test_` / `rk_test_` → 测试模式，`sk_live_` / `rk_live_` → 生产模式。

#### 4.2.1 档位口径（人民币 / 美元一致）

- **程序不预置任何档位**：人民币与美元的档位都从空开始，完全由平台管理员在后台「计费设置」里新增、编辑、删除。
- 档位 = 预设充值金额（该币种最小单位，整数）+ 赠送百分比（0–100）；它不是独立价格，不改变汇率，只在用户按该金额充值时额外送积分。
- 两种币种各自维护、互不复制、互不换算；改人民币档位不影响美元档位。
- 允许 0 档：未配置档位时，用户端不显示档位区，只显示自定义金额输入（仍需满足最低充值）。
- 同一币种内档位金额不得重复；建议按金额升序展示（排序可由后台拖拽或按金额自动排序）。
- 只有支付金额与某档金额**完全相等**才命中赠送；自定义金额不享受档位赠送。
- 存量库中已有的档位原样保留，升级不覆盖；库中没有档位时返回空数组，不再回落到代码默认档。

### 4.3 数据模型

#### 4.3.1 `RechargeOrder` 扩展

```prisma
model RechargeOrder {
  // ...现有字段保留
  /// 订单币种：CNY | USD（金额字段为该币种的最小单位：分 / 美分）
  currency    String @default("CNY") @db.VarChar(8)
  /// 渠道侧引用：Stripe Checkout Session id（cs_...）；微信可留空
  providerRef String @default("") @map("provider_ref") @db.VarChar(128)
  /// 已退款金额（订单币种最小单位）
  refundedAmountMinor       Int     @default(0) @map("refunded_amount_minor")
  /// 已冲回本金 / 赠送积分
  refundedPointsAmount      Decimal @default(0) @map("refunded_points_amount") @db.Decimal(18, 4)
  refundedBonusPointsAmount Decimal @default(0) @map("refunded_bonus_points_amount") @db.Decimal(18, 4)
  /// NONE | PARTIAL | FULL
  refundStatus              String  @default("NONE") @map("refund_status") @db.VarChar(8)
  // ...
  @@index([currency, createdAt])
  @@index([channel, currency, createdAt])
}
```

- `amountCents` 语义改为「订单币种的最小单位」，存量数据默认 `CNY`，无需回填。
- `rateAmount` 语义改为「1 个订单币种单位 = N 积分」。
- `transactionId` 继续做渠道交易号唯一键：微信存 `transaction_id`，Stripe 存 `payment_intent`（`pi_...`），都以各自前缀区分，不会碰撞。
- `channel` 取值扩为 `WECHAT` / `STRIPE`。

#### 4.3.2 新增 `PaymentEventLog`

```prisma
/// 支付事件日志：下单、回调验签、忽略、入账、失败、查单兜底全留痕
model PaymentEventLog {
  id           Int      @id @default(autoincrement())
  /// WECHAT | STRIPE
  channel      String   @db.VarChar(16)
  /// Stripe event.id；微信为「交易号 + 状态」派生键；仅用于审计去重展示
  eventId      String?  @unique @map("event_id") @db.VarChar(191)
  /// checkout.session.completed / wx.notify / stripe.query.fallback ...
  eventType    String   @map("event_type") @db.VarChar(64)
  orderNo      String   @default("") @map("order_no") @db.VarChar(32)
  userId       String   @default("") @map("user_id") @db.VarChar(64)
  /// RECEIVED | VERIFIED | REJECTED | IGNORED | PROCESSED | FAILED
  result       String   @db.VarChar(16)
  amountMinor  Int      @default(0) @map("amount_minor")
  currency     String   @default("") @db.VarChar(8)
  message      String   @default("") @db.VarChar(500)
  /// 原始报文（仅管理员可查；控制台日志不打印原文）
  payload      Json?
  clientIp     String   @default("") @map("client_ip") @db.VarChar(64)
  createdAt    DateTime @default(now()) @map("created_at")

  @@index([orderNo, createdAt])
  @@index([channel, result, createdAt])
  @@map("payment_event_logs")
}
```

设计要点：**事件日志是审计，不是结算门闩**。不采用「日志写成功就跳过结算」，否则一旦日志落库后进程崩溃，会永久丢积分。结算幂等仍由「订单状态 + `transactionId` 唯一 + `point_transactions.idempotency_key` 唯一」保证；事件日志可重复写、按 `eventId` 更新结果。

#### 4.3.3 新增 `RechargeRefund`

```prisma
/// 充值退款单：支持全额与部分退；按订单币种退款，按建单时锁定的汇率冲回积分
model RechargeRefund {
  id         Int    @id @default(autoincrement())
  refundNo   String @unique @map("refund_no") @db.VarChar(32)
  orderId    Int    @map("order_id")
  orderNo    String @map("order_no") @db.VarChar(32)
  userId     String @map("user_id") @db.VarChar(64)
  /// WECHAT | STRIPE
  channel    String @db.VarChar(16)
  /// CNY | USD
  currency   String @db.VarChar(8)
  /// 退款金额（订单币种最小单位）
  amountMinor          Int     @map("amount_minor")
  /// 本次应冲回的本金 / 赠送积分（建单时锁定，改汇率不追溯）
  pointsAmount         Decimal @map("points_amount") @db.Decimal(18, 4)
  bonusPointsAmount    Decimal @default(0) @map("bonus_points_amount") @db.Decimal(18, 4)
  /// PENDING_REVIEW | CREATED | PROCESSING | SUCCESS | FAILED | REJECTED | CLOSED
  status               String  @default("CREATED") @db.VarChar(16)
  reason               String  @default("") @db.VarChar(200)
  /// 渠道退款单号：Stripe re_... / 微信 refund_id
  providerRefundId     String? @unique @map("provider_refund_id") @db.VarChar(128)
  /// 渠道侧状态原样（succeeded / pending / SUCCESS / ABNORMAL ...）
  providerStatus       String  @default("") @map("provider_status") @db.VarChar(32)
  /// 积分冲回完成时间；渠道已退但冲回失败时为空，由日批重试
  pointsSettledAt      DateTime? @map("points_settled_at")
  requestedBy          String  @default("") @map("requested_by") @db.VarChar(64)
  reviewedBy           String  @default("") @map("reviewed_by") @db.VarChar(64)
  reviewedAt           DateTime? @map("reviewed_at")
  failReason           String  @default("") @map("fail_reason") @db.VarChar(500)
  rawPayload           Json?   @map("raw_payload")
  createdAt            DateTime @default(now()) @map("created_at")
  updatedAt            DateTime @updatedAt @map("updated_at")
  refundedAt           DateTime? @map("refunded_at")

  @@index([orderNo, createdAt])
  @@index([userId, createdAt])
  @@index([status, createdAt])
  @@map("recharge_refunds")
}
```

`point_transactions` 的类型语义补一条：`REFUND` 正数＝消费退款（现有 `refundTx`），负数＝充值退款冲回积分；两类都用 `idempotency_key` 兜底，互不混淆。

### 4.4 后端设计

#### 4.4.1 新增 `StripePayClient`

文件：`backend/src/points/stripe-pay.client.ts`，对齐 `WechatPayClient` 的形态。

- **不引入 Stripe SDK**：SDK 内部自带 `fetch`，会绕过 `httpRequest`，违反「网络出口唯一」。改为用 `httpRequest` 直连 `https://api.stripe.com`，表单编码请求体，`Authorization: Bearer <secret>`。
- 方法：
  - `createCheckoutSession(order, urls)`：`mode=payment`、`client_reference_id=orderNo`、`line_items[0][price_data][currency]=usd`、`unit_amount=amountCents`、`product_data[name]`、`quantity=1`、`expires_at=now+30min`、`metadata[orderNo]`、`payment_intent_data[metadata][orderNo]`；带 `Idempotency-Key: orderNo`，网络重试不会生成两笔收银台。返回 `{ id, url, ... }`。
  - `retrieveSession(sessionId)`：`GET /v1/checkout/sessions/{id}?expand[]=payment_intent`，用于查单兜底。
  - `expireSession(sessionId)`：`POST /v1/checkout/sessions/{id}/expire`，用于超时关单。
  - `refund(paymentIntentId, amountMinor, refundNo, reason)`：`POST /v1/refunds`，按 `payment_intent` 退指定金额（支持部分退），带 `Idempotency-Key: refundNo`；返回 `{ id, status, amount }`。
  - `retrieveRefund(refundId)`：`GET /v1/refunds/{id}`，用于退款状态兜底。
  - `verifyWebhook(rawBody, signatureHeader, secret)`：本地验签（见下）。
  - `testConnection()`：`GET /v1/account`（受限密钥无权限时回落 `GET /v1/balance`），返回账户 id / 国家 / 默认币种，供后台「测试连接」。
- 验签：解析 `Stripe-Signature` 的 `t` 与多个 `v1`；用 `HMAC-SHA256(secret, \`${t}.${rawBody}\`)` 计算，`timingSafeEqual` 比对任一 `v1`；时间戳容差 300 秒。失败即拒绝。
- 超时、并发、操作标签统一走 `httpRequest`：`operation: 'stripe:checkout' | 'stripe:query' | 'stripe:expire' | 'stripe:refund' | 'stripe:refund-query' | 'stripe:account'`，超时建议 15s。
- 错误处理：Stripe 返回非 2xx 时解析 `error.message`，转成可执行的 `BusinessException`（例如「Stripe 密钥无效，请在后台支付渠道重新配置」），不把原始报文抛给用户。

#### 4.4.2 设置服务扩展

`PointsSettingsService`：

- `PointsSettings` 增加：`currency`、`rateUsd`、`rechargeMinCentsUsd`、`rechargeTiersUsd`、`rechargePendingLimit`、`wechatEnabled`、`stripeEnabled`、`stripeConfigured`、`stripeMode`、`stripePromotionCodes`、`stripeSuccessUrl`、`stripeCancelUrl`、`refundEnabled`、`refundWindowDays`、`refundMaxPercent`、`refundMinCents`、`refundNeedReview`、`refundAllowNegative`、`wechatRefundNotifyUrl`。
- `view()` 增加上述只读字段；`save()` 白名单增加对应非敏感键，并对 `currency` 做枚举校验、对汇率 / 金额 / 档位 / 退款比例做数值校验（整数、正数、赠送 0–100、退款比例 1–100）。
- **档位读取与保存**：`view()` 读取库中的 `recharge_tiers` / `recharge_tiers_usd`，没有配置或 JSON 损坏时返回**空数组**，不再回落到代码默认档；`save()` 允许空数组，校验同一币种内金额不重复、赠送 0–100、最多 12 档。人民币与美元档位分别读写，互不复制。
- 新增 `saveStripeConfig({ secretKey?, webhookSecret?, publishableKey?, successUrl?, cancelUrl?, promotionCodes? })`：空串 = 清除、不传 = 保持；两个密钥密文入库。
- 新增 `stripeCredentials()`：解密后仅服务端使用，返回 `{ secretKey, webhookSecret, publishableKey, successUrl, cancelUrl, promotionCodes, configured, mode }`。
- 渠道可用性判定集中一处：
  - `wechatAvailable = wechatEnabled && wechatConfigured`
  - `stripeAvailable = stripeEnabled && stripeConfigured && rateUsd > 0`
  - `refundAvailable = refundEnabled`（用户端入口总开关；具体订单还受退款窗口、金额上限、积分余额约束）
  - 默认币种不可用时回落到可用币种。
  - 退款执行只看「渠道是否配置」而不看「渠道是否开放」：已支付订单在渠道关闭后仍可退。

#### 4.4.3 下单流程（统一入口）

充值下单接口扩展入参：`channel: 'NATIVE' | 'H5' | 'STRIPE'`。币种由渠道推导（NATIVE/H5 → CNY，STRIPE → USD），不接受前端自报币种。

两种币种共用规则：档位为空时只接受自定义金额；自定义金额不享受档位赠送；只有金额与某档完全相等才命中赠送。

人民币（现有微信链路保持不动，仅补校验）：

1. 校验 `wechatAvailable`。
2. 取档位或自定义金额，校验最低金额与整数分。
3. 命中档位赠送；`points = (cents / 100) * rate`。
4. 建单（`currency: 'CNY'`、`channel: 'WECHAT'`、锁定 `rateAmount`），调微信下单，回二维码 / H5 链接。

美元（新增）：

1. 校验 `stripeAvailable`；未配置密钥 / 未设汇率时给出可执行报错（缺什么、去哪配）。
2. 取美元档位或自定义金额；校验 `>= rechargeMinCentsUsd` 且 `>= 50` 美分；上限保护 10,000 美元/单。
3. 命中美元档位赠送；`points = (cents / 100) * rateUsd`，保留 4 位。
4. 先用 `allocateNo` 建单（`currency: 'USD'`、`channel: 'STRIPE'`、`status: CREATED`、锁定 `rateAmount`）。
5. 再用订单号作为幂等键创建 Stripe Checkout Session；成功则写回 `providerRef`（`cs_...`）并记录 `payment_event_logs`（`stripe.checkout.create` / `PROCESSED`）。
6. Session 创建失败：订单置 `FAILED`，记录 `FAILED` 事件与结构化错误日志，向用户返回可执行提示。
7. 返回 `{ orderNo, currency, amountCents, pointsAmount, bonusPointsAmount, rate, channel: 'STRIPE', payUrl }`。前端跳转 `payUrl`。

每人最多 `recharge_pending_limit`（默认 5）笔待支付充值订单，防刷收银台会话；超限时提示「有未完成订单，请先完成或等待过期」。

#### 4.4.4 Webhook：`POST /api/pay/stripe/webhook`

公开路由，注册在 `registerPointsPublicRoutes`，与微信回调同层；必须读取**原始文本**（`c.req.text()`），不能用解析后的 JSON 验签。

处理顺序：

1. 取 `Stripe-Signature`；渠道未配置密钥 → 403。
2. 验签失败 → 400（Stripe 会重试，但不留可结算状态）。
3. 验签成功 → 记录 `payment_event_logs`（`eventId = event.id`、`result = VERIFIED`、`payload` 原样）。
4. 按事件分派：
   - `checkout.session.completed`：仅当 `status=complete` 且 `payment_status=paid` 才入账；`unpaid` 只记录、等待异步结果。
   - `checkout.session.async_payment_succeeded`：入账。
   - `checkout.session.async_payment_failed`：订单未 PAID 时置 `FAILED`，记录事件。
   - `checkout.session.expired`：订单未 PAID 时置 `CLOSED`。
   - `refund.updated`（可选 `refund.created` / `charge.refunded`）：转交退款服务，按 `providerRefundId` 或 metadata `refundNo` 收敛退款单状态；`succeeded` 触发积分冲回，`failed` 标记退款失败。
   - 其他事件：记录 `IGNORED`，不处理。
5. 入账前校验：订单存在、`channel=STRIPE`、`currency=USD`、`amount_total` 与订单金额一致、`client_reference_id` 匹配。任一不符 → 记录 `FAILED` 并告警，不入账（确定性错误回 200，避免无意义重试）。
6. 入账成功后事件日志置 `PROCESSED`；可重试错误（数据库故障等）回 5xx，让 Stripe 重试。
7. **渠道只关开关、不删密钥时，Webhook 仍正常结算存量订单**；仅记录一条「渠道已关闭但仍结算」的告警日志。

应答约定：签名错误 400；未配置 403；已验签并处理（含忽略 / 确定性失败）200；可重试故障 5xx。

#### 4.4.5 统一结算（渠道无关）

把现有 `RechargeService.settle` 重构为统一入口：

```ts
type PaymentSettlement = {
  channel: 'WECHAT' | 'STRIPE';
  orderNo: string;
  transactionId: string;   // 微信 transaction_id / Stripe payment_intent
  amountMinor: number;     // 渠道实收金额（最小单位）
  currency: 'CNY' | 'USD';
  eventType: string;
  rawPayload: string;
  clientIp?: string;
};
```

结算步骤保持不变（这是现状最值得保留的部分）：

1. 校验订单与渠道 / 币种 / 金额一致。
2. 支付确认：`updateMany({ id, status: { not: 'PAID' } })` 置 PAID、写 `transactionId`、`paidAt`、`notifyPayload`；并发重复回调撞 `transactionId` 唯一约束视为已确认。
3. 本金入账：`points.credit(..., idempotencyKey: recharge:<orderId>:principal)`。
4. 赠送入账：`idempotencyKey: recharge:<orderId>:bonus`。
5. 邀请人首充返奖（现有 `grantInviterFirstRecharge`，按 PAID 单判定首充，跨币种口径一致）。
6. 每一步可重入：回调重试、主动查单、日批兜底只补齐缺失步骤，不重复入账，也不因「已 PAID」而跳过赠送。

新增金额校验：微信回调也校验 `amount.total` 与订单金额一致（现状未校验，属于补强）。

#### 4.4.6 查单与关单兜底

- `query(userId, orderNo)`：订单仍 `CREATED` 时按渠道查上游：
  - 微信：沿用现有 `pay.query`；
  - Stripe：`retrieveSession`；`complete + paid` → 用 Session 构造 `PaymentSettlement` 结算（`eventType: 'stripe.query.fallback'`）；`expired` → 置 CLOSED。
- `closeExpired(olderThan)`（日批调用）：
  - 微信：沿用现有查单 + 关单；
  - Stripe：先 `retrieveSession`；已付 → 补结算；仍 open → `expireSession` 后置 CLOSED；已过期 → 置 CLOSED。
- Checkout Session 的 `expires_at` 设 30 分钟；即使日批没跑到，Stripe 也会发 `checkout.session.expired`。

#### 4.4.7 退款（全额 / 部分退）

退款是独立能力，建议新增 `backend/src/points/recharge-refund.service.ts`，不把逻辑继续堆进 `RechargeService`。

**用户端可用条件**（全部满足才显示入口）：

1. `refund_enabled = 1`。
2. 订单属于本人、`status = PAID`、渠道凭据仍配置（渠道开关关闭不影响退款）。
3. 在 `refund_window_days` 内（按 `paidAt` 计算；0 = 不限）。
4. 剩余可退金额 > 0，且本次退款 ≥ `refund_min_cents`。
5. 若 `refund_allow_negative = 0`，本次积分冲回金额不得超过当前积分余额。

**可退金额与积分冲回计算：**

- `累计可退上限 = order.amountCents × refund_max_percent / 100`。
- `剩余可退 = 累计可退上限 - order.refundedAmountMinor`。
- 积分冲回按「本次退款金额 / 订单金额」比例计算，同时冲本金与赠送：
  - 普通部分退：`本轮应冲 = round4(订单积分 × (已退金额 + 本次退款) / 订单金额) - 已冲积分`；
  - 退到订单全额时：用「订单积分 - 已冲积分」做尾差校正，避免 4 位小数累计误差。
- 本次应冲金额在建退款单时锁定，之后改汇率不追溯。
- 示例：$10 订单到账 700 积分，退 $4 → 冲回 280 积分（本金与赠送按各自金额同比例冲回）。

**请求与审核：**

1. 用户提交退款单（金额、原因）。
2. `refund_need_review = 1`：退款单置 `PENDING_REVIEW`，管理员在后台「退款单」里通过 / 驳回；通过后执行渠道退款，驳回置 `REJECTED` 并记录原因。
3. `refund_need_review = 0`：提交即执行。
4. 同一订单可多次部分退，累计不超过上限；每次生成独立 `refundNo`（如 `RF` 前缀）。

**渠道退款执行：**

- Stripe：`POST /v1/refunds`，`payment_intent` 取订单的 `transactionId`，`amount` 为本次退款最小单位，`metadata[refundNo]`、`metadata[orderNo]`，`Idempotency-Key: refundNo`。状态映射：`succeeded → SUCCESS`，`pending → PROCESSING`，`failed / canceled → FAILED`。`PROCESSING` 由 `refund.updated` Webhook 或主动 `retrieveRefund` 收敛。
- 微信：新增 `refundSubmit`（保留现有 `refund` 方法给商城等业务，不改变其「只认 SUCCESS」的语义），`out_refund_no = refundNo`，`amount.total = 订单金额`、`amount.refund = 本次退款`，带独立退款回调地址。状态 `SUCCESS → SUCCESS`，`PROCESSING → PROCESSING`，`ABNORMAL / CLOSED → FAILED / CLOSED`，并用 `refundQuery` 兜底。
- 只有渠道明确成功才算退款成功；`PROCESSING` 保持处理中，不提前改订单为已退款。

**渠道成功后的本地结算（幂等、可重入）：**

1. 退款单置 `SUCCESS`、写 `providerRefundId`、`refundedAt`。
2. 订单累加 `refundedAmountMinor` / `refundedPointsAmount` / `refundedBonusPointsAmount`，并据累计金额刷新 `refundStatus = PARTIAL | FULL`。
3. 冲回积分：新增 `rechargeRefundTx`，写负数 `REFUND` 流水（本金、赠送分开），`idempotency_key` 为 `refund:<refundNo>:principal` / `:bonus`；余额减少、累计充值金额同步减少。
4. 若 `refund_allow_negative = 0` 但结算瞬间余额已被消费：钱已经退出，不能因此阻断退款；退款单照常 `SUCCESS`，`pointsSettledAt` 留空并告警，管理员可人工调账或临时允许负余额。**不允许出现「钱退了、积分没扣、系统还认为正常」的静默状态。**
5. `refund_allow_negative = 1`：允许余额为负，账户置 `ARREARS` 并记 `arrearsSince`；后续充值到账按现有逻辑恢复 `ACTIVE`。
6. 渠道退款失败：退款单 `FAILED`，不动积分与订单退款字段，用户可重新发起（新退款单）。
7. 首充邀请奖励本期不随退款回溯（标记为已知限制）。

**回调与兜底：**

- Stripe Webhook 增加 `refund.updated`（可选再订阅 `refund.created` / `charge.refunded`）：按 `providerRefundId` 或 metadata `refundNo` 找到退款单，更新状态并触发本地结算。
- 微信新增公开回调 `POST /api/pay/wechat/refund-notify`：复用现有平台证书验签与 APIv3 解密，解析 `REFUND.SUCCESS / REFUND.ABNORMAL / REFUND.CLOSED`，按 `out_refund_no` 更新退款单。
- 日批新增「处理中退款对账」：扫描 `PROCESSING` 超过一定时间的退款单，按渠道主动查退款状态；同时重试 `SUCCESS` 但 `pointsSettledAt` 为空的积分冲回。
- 用户退款列表与订单详情可查看退款进度；后台退款单列表可查看渠道单号、积分冲回状态与失败原因。

#### 4.4.8 对账视图

新增只读对账服务（`backend/src/points/payment-reconciliation.service.ts`），数据全部来自本地表，不调外部接口。

- 过滤：日期范围、渠道（全部 / 微信 / Stripe）、币种（全部 / 人民币 / 美元）。
- 汇总指标（按币种分开，绝不把人民币与美元相加）：
  - 支付成功订单数、实收金额；
  - 退款成功金额、退款单数；
  - 净收金额＝实收 - 退款；
  - 发放积分（本金 + 赠送）、退款冲回积分；
  - 待处理：待支付订单数、处理中退款数、待审核退款数。
- 明细：按「日期 × 渠道 × 币种」分组列出上述金额与单量。
- 异常清单（可执行）：
  - 已支付订单缺少本金入账流水；
  - 退款成功但 `pointsSettledAt` 为空；
  - 退款累计金额超过订单金额；
  - 区间内 `payment_event_logs` 中 `FAILED / REJECTED` 的事件（附订单号与原因）。
- 前端放在「充值订单」页签下的子页签：**充值订单 / 退款单 / 对账**，不新增顶层页签。

#### 4.4.9 后台接口

延续现有本地路由风格（points 路由未纳入 contracts 生成表，保持同模式），接口清单以 `backend/src/points/points.routes.ts` 为准。需要在现有基础上补：

- 管理端保存 Stripe 配置、测试连接；
- 管理端保存 / 读取默认币种与美元汇率、最低金额、档位、退款开关与规则；档位保存支持空数组（程序不补默认档）；
- 充值订单列表返回币种、渠道、渠道交易号、已退金额与退款状态；
- 订单详情返回该订单的支付事件时间线与退款记录；
- 用户端退款申请、退款进度查询、本人退款列表（受 `refund_enabled` 与窗口 / 金额限制）；
- 管理端退款单列表、审核通过 / 驳回（开启审核时）、主动查单与冲回重试；
- 管理端对账数据（汇总、明细、异常清单）；
- 公开 `points-config` 与用户 `points/settings` 返回可用币种、各币种汇率 / 最低金额 / 档位、渠道可用性、`refundEnabled` 与退款规则摘要（不含任何密钥）。

`points-config` 保持向后兼容：保留现有 `rate`、`rechargeMinCents`、`rechargeTiers`、`wechatConfigured` 字段，另加 `defaultCurrency` 与 `currencies[]`。

### 4.5 前端设计

#### 4.5.1 用户「积分中心 → 充值」

- 用现有 `PanelTabs` 风格做币种切换（人民币 / 美元），**只有一个币种可用时不渲染切换控件**。
- 人民币：沿用现有「微信扫码 / 微信 H5」与二维码弹窗；金额格式化 `¥`。
- 美元：显示 `$` 金额、美元档位与「1 美元 = N 积分」；主按钮为「前往 Stripe 安全支付」，点击后校验后跳转 `payUrl`（整页跳转，不弹二维码）。
- 档位区只在当前币种配置了档位时显示；0 档时直接显示自定义金额输入，不渲染空的档位网格。
- 金额预览与到账积分按当前币种各自的汇率与档位计算；最终以服务端建单返回为准。
- 从 Stripe 回跳：识别 `orderNo` / `paid` / `canceled` 查询参数，恢复轮询，成功提示「充值成功，到账 X 积分」，取消提示可重试。
- 充值订单列表增加「币种」列，金额按币种格式化。
- 已支付订单在满足条件时显示「申请退款」：`refund_enabled = 1`、在退款窗口内、仍有剩余可退金额、积分余额满足规则；不满足时不显示灰按钮，避免占位。
- 退款弹窗：默认带出剩余可退金额，可改为部分金额；实时展示「本次将冲回多少积分、退款后余额 / 欠费状态」，二次确认后提交。
- 订单行展示退款状态（未退款 / 部分退款 / 已全额退款）与已退金额；订单详情可查看每次退款单、渠道退款单号与积分冲回结果。
- 开启退款审核时，提交后显示「待审核」，审核通过后进入「退款中 / 已退款」。

#### 4.5.2 后台「积分与充值」

- 将现有「微信支付」页签改为「支付渠道」，同屏两张卡片：
  - 微信支付（人民币）：开放开关、配置填写、测试连接、回调地址提示；
  - Stripe（美元）：开放开关、Secret Key / Webhook Secret（留空不改）、可选优惠码开关、测试连接、回调地址与需订阅事件提示、密钥模式徽标（测试 / 生产）。
  - 关闭时配置保留，仅停止新下单；提示「关闭后存量已支付订单仍会到账」。
- 「计费设置」页拆成两组：
  - 人民币：汇率、最低充值、档位；
  - 美元：汇率、最低充值、档位。
  - **档位初始为空，由管理员手动新增 / 编辑 / 删除，程序不预置任何档位**；允许删到 0 档，此时提示「用户端只显示自定义金额」；同一币种金额不得重复，最多 12 档。
  - 顶部放「默认币种」选择（人民币 / 美元），并提示：默认币种渠道不可用时会自动回落。
- 「支付渠道」页签底部增加「退款规则（全渠道）」：
  - 退款总开关（用户端入口）、支付后多少天内可退、单笔订单累计最多可退比例、单次最低退款金额；
  - 是否需要管理员审核、积分不足时是否允许退款并进入欠费；
  - 微信退款回调地址（默认站点域名 + `/api/pay/wechat/refund-notify`）。
  - 总开关关闭时用户端无入口，后台仍可查看历史退款单。
- 「充值订单」页签改为三个子页签：**充值订单 / 退款单 / 对账**：
  - 充值订单：币种、渠道、金额、积分、状态、已退金额；交易号按渠道显示微信交易号或 Stripe 交易号；行展开 / 详情抽屉展示支付事件时间线。
  - 退款单：退款单号、订单号、用户、渠道、币种、退款金额、冲回积分、状态、渠道退款单号、申请 / 审核时间；开启审核时提供通过 / 驳回，处理中提供主动查单，冲回失败提供重试。
  - 对账：日期 / 渠道 / 币种筛选；实收、退款、净收、发放积分、冲回积分、待处理单量卡片；按日 × 渠道 × 币种明细；异常清单可下钻到订单或退款单。
- 所有标签中文展示，枚举值映射为中文（CNY→人民币、USD→美元、WECHAT→微信支付、STRIPE→Stripe；退款状态同理），不裸奔。

#### 4.5.3 格式化

现有 `fmtYuan` 只认 `¥`。抽一个按币种格式化的助手（如 `fmtMoney(minor, currency)`），用户页、订单页、后台共用，避免三处各写一份。

### 4.6 日志与记录口径

| 事件 | 落库 | 控制台日志 |
|---|---|---|
| 管理员改配置 / 开关渠道 | `audit_logs`（action 如 `points.channel.save`，detail 只写字段名，不写密钥） | info |
| 用户建单成功 / 失败 | `payment_event_logs`（`stripe.checkout.create`、`wechat.checkout.create`） | info / error |
| 回调验签失败 | `payment_event_logs`（`REJECTED`） | warn（不打印原文与签名） |
| 回调验签成功 | `payment_event_logs`（`VERIFIED`） | info（只打印事件类型、订单号、事件 id） |
| 入账成功 | `payment_event_logs`（`PROCESSED`）+ `recharge_orders` + `point_transactions` | info |
| 金额 / 币种不符、订单不存在 | `payment_event_logs`（`FAILED`，message 说明原因） | error（触发人工对账） |
| 查单兜底 / 过期关单 | `payment_event_logs`（`stripe.query.fallback` / `expired`） | info |
| 微信回调 | 新增同样的 `payment_event_logs` 记录（现状只落订单 JSON） | info |
| 退款申请 / 审核 / 驳回 | `recharge_refunds` + `payment_event_logs`（`refund.requested` / `refund.reviewed`）+ 管理端审核写 `audit_logs` | info |
| 渠道退款成功 / 失败 | `recharge_refunds` + `payment_event_logs`（`refund.provider.succeeded` / `refund.provider.failed`） | info / error |
| 积分冲回成功 / 失败 | `recharge_refunds.pointsSettledAt` + `point_transactions`（负数 REFUND）+ `payment_event_logs` | info / error（失败触发对账告警） |

隐私与安全：控制台日志不打印完整回调报文、不打印密钥与签名；数据库 `payload` 仅后台管理员可查。

### 4.7 安全与风控

- 密钥密文入库，接口永不回显；后台只显示「已配置」与模式。
- Webhook 强制验签 + 时间戳容差；未配置 Webhook Secret 时拒绝接收。
- 成功 / 取消地址由服务端按 `resolveSiteUrl` 生成，不收用户传入地址，避免开放重定向。
- 生产模式（`sk_live_`）下若站点未配置 HTTPS 域名，后台显示警告（Stripe 回跳与 Webhook 都需要公网 HTTPS）。
- 单笔金额上限保护（建议 10,000 币种单位/单）；每人待支付订单数量上限；`create` 接口沿用现有登录鉴权，必要时加限流。
- 以服务端回调 / 查单结果入账，前端回跳参数只用于提示，不参与结算。
- 退款入口只对本人已支付订单开放，并受「总开关 + 退款窗口 + 累计比例上限 + 最低金额 + 积分余额」多重约束；管理端审核与规则变更全部写审计。
- 退款单号作为渠道幂等键；同一退款单重复提交、Webhook 重放不会重复退款或重复冲回积分。
- 钱已退但积分冲回失败时必须留下 `FAILED` 事件并告警，不允许静默；日批自动重试，管理员可人工调账。
- 争议（dispute）本期只记录日志与告警，不自动扣减积分；退款只能原路退回，不支持退到其他账户。

### 4.8 兼容与迁移

- `currency` 默认 `CNY`，存量订单与流水语义不变。
- `wechat_enabled` 默认 `1`，已配微信的部署升级后行为不变。
- `stripe_enabled` 默认 `0`，未配置 Stripe 时前端不显示美元。
- `points-config` 保留旧字段，旧调用方不受影响。
- 迁移只加列 / 加表，不改既有列类型；SQLite 与 Postgres 都走 Prisma 迁移。
- 小程序商城只支持人民币：Stripe 不接入小程序；积分充值在小程序端暂无入口，本期不影响现有链路。
- 国际站已有的多报价货币保持现状，不与积分充值汇率联动。
- 退款默认关闭（`refund_enabled = 0`），升级后用户端无退款入口；新增表 / 列均带默认值。
- 微信退款回调使用新增的独立地址，不影响现有支付回调 `/api/pay/wechat/notify`。

---

## 5. 实施步骤（确认后执行）

1. **数据模型**：`backend/prisma/schema.prisma` 给 `RechargeOrder` 加 `currency`、`providerRef`、退款累计字段；新增 `PaymentEventLog`、`RechargeRefund`；生成迁移与 Prisma Client（Windows 若 query engine 被占用，先按既有做法处理再生成）。
2. **配置服务**：`points-settings.service.ts` 扩展类型、键白名单、`saveStripeConfig`、`stripeCredentials`、可用性判定、退款规则与退款回调地址；**移除代码内默认档位，未配置时返回空数组**；档位校验允许 0–12 档、金额唯一；敏感键加入 `SECRET_KEYS`。
3. **Stripe 客户端**：新增 `backend/src/points/stripe-pay.client.ts`（走 `httpRequest`），含建单、查单、过期、退款、退款查询、验签、测试连接；补单元测试（验签有效 / 无效 / 超时、错误映射）。
4. **微信客户端扩展**：新增 `refundSubmit`（返回 PROCESSING / SUCCESS 等状态，不改变现有 `refund` 的「只认 SUCCESS」语义）、`parseRefundNotify`；补独立的退款回调地址。
5. **充值服务**：`recharge.service.ts` 抽出统一 `settle` 入参，新增 Stripe 下单 / 回调 / 查单 / 关单分支；微信补金额校验；事件日志写入。
6. **退款服务**：新增 `recharge-refund.service.ts`，实现申请、审核、渠道退款、积分冲回、进度查询、回调与日批重试；`points.service.ts` 增加 `rechargeRefundTx`（负数 REFUND 流水、余额与累计充值冲减、可配置负余额）。
7. **对账服务**：新增 `payment-reconciliation.service.ts`，输出汇总、明细与异常清单；接入日批的「处理中退款 / 未冲回积分」重试。
8. **路由与装配**：`points.routes.ts` 扩展下单 channel、后台 Stripe 配置 / 测试、退款申请 / 审核 / 列表、订单详情事件、对账、公开 config；`app.ts` 注册 Stripe Webhook 与微信退款回调；`services.ts` 注入 `StripePayClient`、退款服务、对账服务。
9. **前端 API**：`frontend/src/api/points.ts` 补类型与方法（币种、美元档位、Stripe 配置、测试、退款、订单详情、对账）。
10. **后台 UI**：`frontend/src/app/admin/_components/points-tab.tsx` 改「支付渠道」双卡片 + 退款规则、计费设置双币种分组、充值订单 / 退款单 / 对账三个子页签；档位支持 0–12 档，去掉现有「至少保留一档」校验，档位初始为空。
11. **用户 UI**：`frontend/src/app/points/page.tsx` 加币种切换、Stripe 跳转、回跳处理、订单币种列、退款入口与退款进度；抽取按币种格式化助手。
12. **测试**：
    - 单元：验签（有效 / 无效 / 超时）、结算幂等（重复事件 / 重复回调）、金额与币种不符拒绝、过期不降级已付单、渠道关闭仍结算存量单、查单兜底、退款比例与尾差、退款幂等、冲回重试、负余额 / 欠费规则。
    - 联调：Stripe 测试模式（密钥由你配置后我用测试模式验证），覆盖成功卡、3DS、取消、Session 过期、Webhook 重放、全额退、部分退、退款失败。
    - 页面：真实浏览器走通「选美元 → 跳转 → 回跳 → 积分到账 → 申请部分退款 → 积分冲回 → 对账视图数字一致」。
13. **文档**：实现完成后同步更新 README 与相关技术说明；本方案文档标注「已实施」。

收口命令：`pnpm typecheck && pnpm lint && pnpm check:architecture`；改过 Prisma 另跑迁移与生成。

---

## 6. 验收清单

- [ ] 后台可分别开关微信（人民币）与 Stripe（美元）；两者同时开时，用户可选币种。
- [ ] 默认币种为人民币；改成美元后，充值页默认展示美元，人民币仍可切回（只要微信可用）。
- [ ] 人民币、美元汇率 / 最低金额 / 档位分别独立生效；改美元汇率不影响人民币。
- [ ] 程序不预置任何档位；未配置档位的币种，用户端只显示自定义金额，不出现空档位区。
- [ ] 管理员可新增 / 编辑 / 删除档位，允许删到 0 档；同一币种金额重复被拒；人民币与美元档位互不影响。
- [ ] 自定义金额不享受档位赠送，只有金额精确命中档位才赠送。
- [ ] 下单锁定币种与汇率；管理员随后改汇率，旧订单到账积分不变。
- [ ] Stripe 测试支付成功后：积分到账、充值记录 PAID、积分流水两条（本金 + 赠送）、支付事件日志完整。
- [ ] 重复 Webhook、重复查单不会重复入账；已支付订单不会被过期 / 失败事件改成失败。
- [ ] 金额或币种与订单不符时拒绝入账并留下 FAILED 事件与告警日志。
- [ ] 微信与 Stripe 订单在后台同一个「充值订单」列表可见，可按渠道 / 币种区分。
- [ ] 管理员改支付配置有审计记录，且任何接口都不回显密钥。
- [ ] 未配置 Stripe 时不显示美元入口；未配置微信时不显示人民币入口。
- [ ] 退款默认关闭；后台打开退款开关后，用户端才出现退款入口。
- [ ] 全额退与部分退都能成功；积分按比例冲回且尾差正确；订单显示「部分退款 / 已全额退款」与已退金额。
- [ ] 退款窗口、累计最多可退比例、单次最低金额、审核开关分别生效。
- [ ] 退款 Webhook 重放、重复提交不会重复退款、不会重复冲回积分。
- [ ] 处理中的退款能通过回调 / 查单收敛；渠道已退但积分冲回失败时必有告警并在日批重试。
- [ ] 对账视图按日期 / 渠道 / 币种分开统计；实收 - 退款 = 净收；异常清单可下钻到订单或退款单。
- [ ] 每人最多 5 笔待支付充值订单，超限有明确提示。
- [ ] 小程序商城无 Stripe 入口；国际站多报价货币不受影响。
- [ ] 微信退款使用独立回调地址，不影响现有支付回调。
- [ ] `pnpm typecheck && pnpm lint && pnpm check:architecture` 通过。

---

## 7. 待确认

1. 美元积分价：请给业务数字（1 美元 = N 积分）。**档位不再需要预置数字**，人民币与美元档位都由管理员在后台自行配置；方案默认 `rate_usd = 0`，未配置时美元渠道不可下单。
2. 目前只去掉「档位」的程序预置；人民币汇率（默认 10）、人民币最低充值（默认 ¥1）、美元最低充值（默认 $5）仍保留默认值。若你希望汇率和最低充值也必须由后台配置（未配置即不可充值），请一并说明，我按同一逻辑改掉。
3. 退款规则默认值请确认：
   - 退款窗口默认 7 天；
   - 单笔订单累计最多可退 100%；
   - 单次最低退款 1 个最小单位；
   - 默认「提交即发起渠道退款」（`refund_need_review = 0`），还是默认「管理员审核后执行」；
   - 积分不足时默认「按余额限制可退金额」（`refund_allow_negative = 0`），还是允许退款并进入欠费。
4. 退款是否确认只原路退回（微信退微信、Stripe 退原卡）？本期按原路退设计。
5. 首充邀请奖励是否随退款回溯？本期不做，标记为已知限制。
6. 对账视图是否需要导出 Excel / CSV？本期先做页面视图，不做导出。
7. Stripe 密钥与账户由你配置；开发完成后可在测试模式联调，不需要你提供账户资料。

除上述业务数字外，其余口径已确认，可按第 5 节顺序实施。

---

## 8. 实施记录（2026-11-27）

### 8.1 已落地

- **数据库迁移**：`backend/prisma/migrations/0174_stripe_dual_currency_refunds/migration.sql`
  - `recharge_orders` 增加 `currency`、`provider_ref`、退款累计字段；
  - 新增 `payment_event_logs`、`recharge_refunds`。
- **设置**：`points-settings.service.ts`
  - 删除代码内默认档位（未配置返回空数组）；
  - 新增默认币种、美元汇率 / 最低金额 / 档位、待支付上限；
  - 新增微信 / Stripe 开关与 Stripe 密钥、退款规则、退款回调地址；
  - Stripe 两个密钥加入密文键。
- **Stripe**：`stripe-pay.client.ts`（统一 `httpRequest`，不引 SDK）、`stripe-webhook.service.ts`
  - Checkout Session 内联金额、查单、过期、退款、退款查询、回调验签、测试连接；
  - 订阅事件：`checkout.session.completed / async_payment_succeeded / async_payment_failed / expired`、`refund.updated`。
- **充值**：`recharge.service.ts`
  - 双币种下单、渠道开关、每人待支付上限；
  - 统一结算（微信 / Stripe），金额与币种校验，事件日志；
  - Stripe 查单 / 过期关单兜底。
- **退款**：`recharge-refund.service.ts`
  - 全额 / 部分退、退款窗口、累计比例、最低金额、可选审核、负余额规则；
  - 微信退款回调与 Stripe 退款事件、处理中查单、积分冲回重试；
  - 订单累计退款字段按 SUCCESS 退款单重算，金额先锁、积分后冲。
- **账本**：`points.service.ts` 新增 `rechargeRefund`（负数 REFUND 流水、余额与累计充值冲减、可欠费）。
- **对账**：`payment-reconciliation.service.ts`，按日期 / 渠道 / 币种分开汇总并输出异常清单。
- **接口**：`points.routes.ts` 新增退款、Stripe 配置 / 测试、订单详情、退款单审核 / 重试、对账、Stripe Webhook、微信退款回调。
- **前端**：用户积分页支持币种切换、Stripe 跳转与回跳、退款申请；后台新增「支付渠道」（微信 + Stripe + 退款规则）与「充值订单 / 退款单 / 对账」子页签。

### 8.2 验证结果

已跑通：

```bash
pnpm typecheck
pnpm lint
pnpm check:architecture
npx jest --config ./test/jest-unit.json src/points/stripe-pay.client.spec.ts src/points/recharge.service.spec.ts src/points/wechat-pay.client.spec.ts
```

- 类型检查：通过；
- 全仓 lint：通过；
- 架构边界：通过；
- 支付 / 退款相关单测：24 项通过（含 Stripe 验签、金额校验、幂等结算、退款冲回、微信退款状态口径）。
- 后端全量单测回归：237 个套件通过、1 个跳过，2059 项通过（首次运行 mini-guide zip 用例超时，重跑通过，属该用例自身耗时波动）。
- 运行时冒烟：`GET /api/points-config` 返回 200，已包含 `currencies` 与 `refund`；`POST /api/pay/stripe/webhook` 未配置时返回 403；`POST /api/pay/wechat/refund-notify` 未配置时返回 500；后台退款接口未登录返回 401。
- 数据库迁移：本地开发库已将 0165–0173 登记为已应用（历史漂移），并成功执行 `0174_stripe_dual_currency_refunds`；`prisma migrate status` 显示 up to date，新表查询正常。

### 8.3 未验证 / 待执行

- **生产库迁移未执行**：本次只迁移了本地开发库（`127.0.0.1:3306/enterprise`）；生产仍须按 `pnpm production:migrate` 流程执行。
- **Stripe 真机联调未执行**：缺少账户密钥；后台配置测试密钥后，需走一遍成功卡、3DS、取消、过期、全额退、部分退、Webhook 重放。
- **浏览器端到端未执行**：本地库已迁移，但未用管理员 / 用户会话实际走完页面流程；需在配置测试密钥后实测用户充值 / 退款与后台对账页面。
- **美元积分价仍待运营给数**：`rate_usd=0` 时美元渠道不可下单；管理员在「计费设置 → 美元」填入后生效。

### 8.4 与方案的偏差

- 退款「积分不足」按 `refund_allow_negative` 执行：关闭时结算会因余额不足失败并留告警，由日批重试；不会出现「钱退了但系统当作正常」的静默状态。
- 微信退款回调头兼容 `Wechatpay-Nonce` 与历史 `wechatpay-nonce-str` 别名。
- 后台「微信支付」与 Stripe 合并为「支付渠道」一个页签，避免继续增加顶层页签。


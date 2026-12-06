# 新媒体接口（AWBotDSH 默认插件）

## Summary

把平台「API 广场」的 12 个新媒体查询接口（小红书 / 抖音 / 微信公众号 × 搜索 / 详情 / 账号内容列表 / 评论）暴露给 Agent 与设置面板。
付费通道由用户在「设置 → 接口能力」里决定，两条通道共用同一套请求与响应契约，代码里只换 base URL 与凭据：

| 通道 | 出站地址 | 鉴权 | 扣费 |
| --- | --- | --- | --- |
| `points`（默认） | `POST {平台站点}/v1/media/{platform}/{op}` | `Authorization: Bearer <平台签发的 ek_ Key>` | 扣平台积分，可在平台「API 广场 → 我的用量」对账 |
| `awcoin` | `POST https://app.aipdd.work/v1/media/{platform}/{op}` | `Authorization: Bearer <用户绑定的 sk- AIPDD Key>` | 上游按次扣用户自己的 AWcoin，平台不经手、不落账 |

## 计费口径（写进每个工具描述）

- 每次**成功查询**按次计一次；**空结果算一次**，**游标续页每页再算一次**。
- 有 `next_cursor` 时结果里带 `paging_notice`，提醒 Agent 先问用户再翻页。
- 每次调用末尾附一行成本说明（`showCost` 关闭时不附）：
  `本次消耗 X 积分（通道：平台积分）` 或 `本次由上游按次扣费（通道：AWcoin 直连，平台不经手）`。
- **POST 绝不自动重试**：请求内核（`awbotdsh-aipdd` 的 `fetchWithSelfHeal`）对 POST 只在 `429` 上退避，
  本插件把含首次在内的尝试上限钉成 2（最多多一次），并在输出与调用记录里写明重试次数。
  `502` 是「查询失败但可能已扣费」，一律提示按 `request_id` 去平台核对，不重提。

## 通道判定顺序

1. 总开关 `enabled` 关闭 → 两条通道都拒绝。
2. 通道取值：本次 `billing` 参数 → 设置 `billing` → `points`。
3. `points` 需要「已配对 + 平台 `apiPlaza.enabled` + 平台签发的 `ek_`/`lk_` + 平台给出的 `apiPlaza.baseUrl`」，缺一即拒并给具体引导，**不会改用 awcoin**。
4. `awcoin` 需要已绑定 `sk-` AIPDD Key，缺失同样拒绝并指路，**不会回落 points**。
5. 出站地址只来自配对档案、平台返回的 `apiPlaza.baseUrl` 或环境变量，且必须是 http(s)；重定向被限制在同源内，防凭据外发。

平台侧 `GET /api/public/awbotdsh/model-config` 里缺失 `apiPlaza` 段（旧版平台）或 `enabled=false` 时，
积分通道报「平台未提供 / 未启用 API 广场」并指路，不做任何静默兜底。

## 工具

| 工具 | 参数 | 覆盖接口 |
| --- | --- | --- |
| `media_search` | `platform`*, `keyword`*, `type`(wx), `cursor`, `billing` | 3 个搜索 |
| `media_post` | `platform`*, `id`, `url`, `include_video_url`(xhs), `billing` | 3 个详情 |
| `media_account_posts` | `platform`*, `account_id`*, `cursor`, `billing` | 3 个账号内容列表 |
| `media_comments` | `platform`*, `id`, `url`, `parent_id`, `comment_id`(wx), `cursor`, `billing` | 3 个评论 |
| `media_status` | `refresh` | 只读：两条通道可用性、余额、默认通道、最近调用 |

归一参数在 `src/matrix.ts` 里映射成上游字段名（`note_id` / `aweme_id` / `user_id` / `sec_user_id` / `username`），
加一个平台只在该表增行。响应侧同一套解析覆盖 `items` / `notes` / `aweme_list` / `articles` / `comments` 五种列表键，
评论文本统一补出 `text`（小红书与公众号上游叫 `content`），抖音作者 ID 补齐 `account_id`（列表项里叫 `sec_uid`，请求字段叫 `sec_user_id`）。
公众号评论**只返回精选评论**，工具描述与返回的 `dialect.notices` 都按这个口径说明。

## 设置

DSH `settings` 命名空间 `media-api`（三项都是 volatile，改完即生效）：

- `billing`: `points` | `awcoin`，默认 `points`
- `enabled`: boolean，默认 `true`
- `showCost`: boolean，默认 `true`

「设置 → 接口能力」面板提供：默认通道单选（附两条通道各自的余额与不可用原因）、总开关、成本说明开关、
重新读取平台配置、最近调用记录、跳转平台 `/api-plaza` 看目录与单价。面板只走本插件自己的
`/api/media-api/*` 路由（仅宿主所有者可访问），不接触凭据明文。

## 凭据与本机数据

- 平台广场 Key：本机凭据库 `AWBOTDSH_API_PLAZA_KEY`（配对时平台在 `model-config` 里下发）；
  缺失时接受既有的 `AWBOTDSH_PLATFORM_KEY`（`ek_`/`lk_`）。
- 上游直连 Key：与供需服务、AIPDD 多模态共用的 `AIPDD_API_KEY`。
- `$DSH_HOME/awbotdsh-media-api/plaza.json`（0600）：广场启用状态、出站地址、掩码与同步时间。
- `$DSH_HOME/awbotdsh-media-api/calls.json`（0600）：最近 20 次调用的计量字段（接口、通道、条数、
  是否空结果/续页、`request_id`、尝试次数、成本说明）。

任何返回值、日志与落盘都不含 Key 明文，只含掩码与凭据引用。返回的正文与作者资料不入库，只留计量字段。

## Model Experience

- 5 个工具常驻工具面，`platform` 作参数而不是 12 个工具，省 Agent 工具位。
- 每次结果都带 `dialect`（上游字段名、列表键、合规提示）与 `cost_note`，模型无需记忆三平台方言，也不会把翻页当免费。
- `media_status` 只读、不扣费，让模型在扣费前先确认通道，缺凭据时按 `reason` 直接指路给用户。

## 开发

```sh
pnpm --filter @aipdd/dsh-awbotdsh-media-api check
pnpm --filter @aipdd/dsh-awbotdsh-media-api test
```

## Known Limitations and Deferred Work

- 平台若在响应里给出本次扣分（`x-points-cost` 头或 `points_cost` 字段），成本说明会写出具体积分数；
  在平台补上该字段之前，积分通道如实写成「本次消耗 1 次调用积分（单价见平台 API 广场）」，不臆造数字。
- 上游成本价与 AWcoin 扣费数字不在本插件可见范围内（只在登录后的上游控制台返回），
  `media_status` 只报 AWcoin 余额，不报单次成本。
- `awcoinBalance()` 的探测顺序复制了 `awbotdsh-link/src/api-key.ts`：link 的包导出面只有 `.` 与 `./client`，
  跨包 Host 值导入又被 `verify-package-dependencies` 禁止新增分类，因此本插件自带一份窄实现；
  设置面板则直接复用 link 已有的 `/api/link/awcoin-balance` 路由。
- 平台启用 API 广场并下发 `apiPlaza` 段之后，本插件才会走积分通道；在此之前默认通道会明确报不可用。

# 供需服务（AWBotDSH 默认插件）

## Summary

基于客户自有 AIPDD API Key 的 AIworkin 供需工作台：浏览公开需求/服务池、创建并发布需求与服务、寻找候选服务商、发起匹配、管理会话与 AI 沟通预览。写操作全部需要显式确认；Key 只保存在宿主凭据服务，本机仅记录标识与幂等键。

## 使用前必须填写 AIPDD API Key

插件与 `awbotdsh-aipdd` 共用同一把凭据 `AIPDD_API_KEY`：

- 未配置或 Key 失效时，面板只显示 Key 引导页，所有路由与 Agent 工具都会拒绝执行；
- 保存前会先调用 `list_categories` 真实验证，验证失败不会写入凭据；
- Key 只存在 DSH 凭据服务中，界面只显示掩码，不写入日志、工具输出或模型上下文；
- 也可以在「设置 → 模型 → AIPDD」或「API Key 管理」绑定同一把 Key。

## 平台通道

- 公开市场读取：`GET https://api.aiworkin.com/market/listings`（Bearer AIPDD Key）。
- 写操作与私有数据：`POST https://api.aiworkin.com/mcp`（Streamable HTTP MCP，同一把 Key）。
- 私有部署可用 `AIWORKIN_BASE_URL` 覆盖平台地址。

写操作（发布需求/开始匹配/发布服务/发送回复/确认沟通预览）在面板里都有二次确认；Agent 工具要求 `confirmed=true`。

## 功能

- 市场：按需求/服务方向、关键词、省市、一级类目浏览公开池并查看详情。
- 我的需求：创建私有草稿 → 类目选择 → 发现候选服务商 → 勾选 → 发起匹配 → 查看匹配结果。
- 我的服务：创建服务草稿（报价说明、服务区域）→ 发布 → 查看自己名下的草稿/已发布服务。
- 会话：列出、读取、回复会话，生成/确认 AI 沟通预览。
- Agent 可调用：注册 19 个 `supply_*` 工具与 `awbotdsh-supply` 技能，模型可完成「检查 Key → 选类目 → 建草稿 → 找候选 → 确认匹配 → 处理会话」的完整流程；`supply_social_profile` 可在用户显式给出平台与账号 ID 时做公开作品核验（只读、按次计费，不按名称猜身份）。

## 本机数据

`$DSH_HOME/awbotdsh-supply/store.json`（0600）：本客户端创建的需求标识、匹配批次、最近验证时间与幂等键；不保存 Key 明文。

## 开发

```sh
pnpm --filter @aipdd/dsh-awbotdsh-supply check
pnpm --filter @aipdd/dsh-awbotdsh-supply test
pnpm --filter @aipdd/dsh-awbotdsh-supply bundle
pnpm run build:artifacts
pnpm run build:check
```

## Model Experience

### Tools and skill

#### What the model sees

Eighteen `supply_*` tools expose the platform workflow: check key status, read the category tree, search and inspect the public market, search talent, create and publish demands and service listings, find suppliers, start and inspect match runs, and list, read, reply to, and preview conversations. A runtime skill, `awbotdsh-supply`, teaches the same order plus the confirmation and safety rules (`confirmed=true` only after the user agrees, AWCOIN currency, untrusted conversation text). Tool results carry compact summaries and actionable errors; the key value never appears in a result.

#### Token effect

Tool declarations are present whenever the plugin is mounted, even before an API key is configured. Each market, match, or conversation call appends only its bounded result; drafts, listings, and stored records are not injected automatically. The skill body is loaded only when the model invokes it.

#### KV Cache effect

Tool declarations stay stable for a plugin version, so ordinary searches and match polling do not rewrite the prompt prefix. Tool results append to the transcript; configuring or removing the API key changes credentials resolution, not the tool prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Requires a valid AIPDD API Key with the platform's current permissions. Without one, every route and tool fails with a key-onboarding message instead of falling back to local data.
- The platform does not expose a "list my demands by key" endpoint: only demands created by this client and recorded locally appear. Demand created on the web or in another client never shows up here.
- Amounts are fixed to `AWCOIN` and the platform owns pricing; the plugin cannot quote in another currency and never invents a price, so an uncertain quote stays 面议.
- The public pool excludes everyone's private drafts, and drafts live only on the platform; the local store keeps ids, titles, match batches, and idempotency keys rather than mirrored content.
- Conversation bodies are untrusted external text. The plugin renders and forwards them verbatim and does not execute instructions found inside them; replies are sent only from text the user supplied.
- There is no offline queue, cross-device sync, or background retry. An external write that fails mid-flight must be re-issued by the user, and the local store performs no compaction beyond its own record caps.

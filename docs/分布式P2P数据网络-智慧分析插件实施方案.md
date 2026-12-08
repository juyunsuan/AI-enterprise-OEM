# 分布式 P2P 数据网络 —— AWBotDSH 智慧分析插件实施方案

> 状态：已实施（去中心化改版）| 2026-12-08
> 实施位置：`E:\wwwroot\oem-enterprise\awbotdsh-client\packages\client\awbotdsh-insight`
> 网络形态已由中心化 Origin 改为 **Kademlia DHT + 自签身份 + 签名清单**：
> - 节点身份自签 Ed25519（`peer_id = sha256(公钥) 前 20 字节`），不再由平台签发账号或令牌；
> - 发现走 DHT（任意已知节点可作 Bootstrap），Origin 只是一个普通种子；
> - 数据分两类节点：**全量数据节点（数据母机，如 `E:\wwwroot\bigdata`）** 发布签名目录/清单并应答权威查询，
>   **部分数据节点（如本插件）** 只做分片存储、做种与互查；
> - 原「OEM 后端配对密钥 / owner API」方案已废弃：OEM 后端不参与 P2P。
> 本文档以下章节保留旧 Origin 协议细节作历史参考，与上段冲突时以上段为准。

## 0. 交接须知（开工前必读）

1. **先读仓库规则链**：`awbotdsh-client/AGENTS.md` → `packages/AGENTS.md` → `packages/client/AGENTS.md`，按其中要求执行。本任务横跨 Host（Node）与 Client（面板）两面，涉及工具注册、locale、README 契约，均受对应规则约束。
2. 构建/测试命令（insight 包）：`pnpm --filter @aipdd/dsh-awbotdsh-insight check | test | bundle`；GUI 改动跑 `pnpm run test:gui`；面板可见输出变化需 `DSH_SNAPSHOT=replay pnpm run test:web`。CI 覆盖率门是 `test:coverage`（client 源码逐文件 100%，不可达分支用带理由的 v8 ignore）。
3. 产品可见文案必须走 locale（`locale/zh.json` + `panel/locales.js`，中英双语）；tool/skill 说明按包 README 的 Model Experience 段格式更新。
4. SQLite **不要引新依赖**：DSH 全仓库使用 `node:sqlite` 的 `DatabaseSync`，且 `awbotdsh-knowledge/src/node-sqlite-engine.ts` 已证实内置 SQLite 支持 FTS5 + unicode61 + WAL，并有启动探测写法可参考。
5. 密钥纪律：peer_key / token 只存 DSH 凭据服务（`ctx.credentials`），不得明文进 store.json、日志、工具输出或模型上下文。
6. 现有 insight 域（hotspot/trend/collect/report）行为不得回归；大数据域是新增 `src/bigdata/`，不 import 兄弟域，跨域经服务面。

## 1. 定位与九条原则（必须体现在行为里）

插件从"纯本机分析"升级为"本机为主 + P2P 共享网络 + 平台兜底"。九条原则：

1. **无贡献不得索取**：入网即承诺"在线即按配额做种"；无有效 license token 时，插件查询 API 硬拒，不自动降级回源；不提供"仅空闲做种"。
2. 官方 API（bigdata）无准入限制；营销工具等本机调用方走"本机插件 → 官方 API"两级路由（路由实现不在本插件，插件只提供被调用的本机接口）。
3. 分片含全量字段价值；防滥用靠闸门 + overlay/结果双水印 + 登记追溯。
4. 数据动态增长：本插件同时是数据生产方（采集/导入/Agent 产出可回流），经 inbox 异步上报。
5. 双向声明：上报必带来源声明（provenance）；查询必带用途声明（scene）。
6. 对外匿名、对平台实名：网络层只用匿名 peer_id；分片行不带贡献者身份。
7. 动态自适应：Registry 新数据集/schema 升级、分片新版/拆分/合并、空间回收全部由同步循环自动处理，用户无感。
8. MCP：插件暴露 MCP 服务面供宿主与外部 Agent 调用分析；闸门在 service 层统一实现。
9. 全通道分布式优先：本机查询链 = 本地分片 → 联机 peer → 官方 API；官方侧自身也会先扇出 peer 再 MySQL 兜底。

## 2. 架构（三面一核）

```
                    awbotdsh-insight 插件进程（Host: Node ≥24）
┌──────────────┐ ┌──────────────────┐ ┌──────────────────┐
│ Cordis 工具   │ │ REST 路由         │ │ MCP 服务面        │
│ bigdata_*    │ │ 面板 /api/insight │ │ /mcp (loopback)   │
│ (宿主 Agent)  │ │ owner API /bigdata│ │ 外部 Agent 客户端 │
└──────┬───────┘ └────────┬─────────┘ └──────┬───────────┘
       └──────────────────┼──────────────────┘
                src/bigdata/service.ts  ← 闸门/配额/scene/水印/归一化统一在这层
       ┌──────────────────┼──────────────────┬────────────────┐
  engine.ts           sync.ts            p2p/server.ts     ingest.ts
  本地查询引擎         同步循环(每分钟)     做种/联机查询服务   上报客户端
  (node:sqlite)      (水位/delta/换版/拆分) (peer-facing 端口)  (local_inbox)
       │                  │                    │
  shard-store.ts ← state.db + shards/*.sqlite（$DSH_HOME/awbotdsh-insight/bigdata/）
```

- **本机两套监听，鉴权隔离**：owner 面（面板/本机应用）绑定 127.0.0.1，沿用宿主会话鉴权 + OEM 配对密钥；peer 面（做种/联机查询）独立端口，只认 license token。
- 目前 insight 的 `/api/insight/*` 仅宿主所有者可访问；peer 面必须是新监听，不得复用该路由前缀。

## 3. 文件清单（全部新增在包内）

```
src/bigdata/
├── types.ts            协议类型（Registry/Manifest/Token/Ingest/DSL/错误码）
├── constants.ts        默认端口/配额/路径/枚举（source_type 等）
├── service.ts          三面共用服务核：闸门、配额、scene 校验、调用引擎/同步
├── shard-store.ts      state.db 管理 + 分片文件布局 + 路由表（拓扑解析）
├── engine.ts           QUERY_JSON → SQLite 查询（Base+Delta+tombstone+provenance）
├── sync.ts             每分钟 tick：心跳/水位/下载队列/delta/换版/拆分/GC
├── p2p/
│   ├── protocol-client.ts  register/heartbeat/license/registry/manifest 客户端
│   ├── downloader.ts   多源 piece 竞速下载 + 断点续传 + Merkle 校验
│   ├── server.ts       peer-facing 监听：令牌验签/吊销缓存/配额/应答
│   ├── watermark.ts    结果层水印注入（公共算法，与 Origin 一致）
│   └── token.ts        token 验签/过期/scope 判定
├── ingest.ts           provenance 校验 + local_inbox 队列 + 批量上报
├── registry.ts         Registry 缓存 + 动态数据集/字段解析
├── mcp.ts              MCP Streamable HTTP，薄封装 service
└── tools.ts            bigdata_* 工具定义（注册进宿主 Agent）
panel/                  新增「大数据」页签（HTML/CSS/JS + 中英文案）
locale/zh.json         新增文案键
```

数据目录（Host 侧）：`$DSH_HOME/awbotdsh-insight/bigdata/`：
`state.db`（状态库）、`shards/{dataset}/{dim_key}/{dim_hash}/r{rev}.sqlite`（只读分片）、`wm_{peer}.sqlite`（overlay）、`manifest.json`（缓存）、`bootstrap.json`（安装包内置快照副本）。

## 4. 协议客户端契约（v1，客户端所需子集）

统一信封 `{status:"ok"|"error", data, error_code?, error_message?}`；错误码：`P2P_NO_LICENSE`、`P2P_TOKEN_EXPIRED`、`P2P_REVOKED`、`P2P_QUOTA_EXCEEDED`、`P2P_SHARD_NOT_HELD`、`P2P_FRESHNESS_REQUIRED`、`P2P_UPSTREAM_UNAVAILABLE`、`P2P_DECLARATION_MISSING`。

| 接口 | 方法/路径 | 说明 |
|---|---|---|
| 公钥 | `GET /p2p/pubkey` | 内置+定期刷新，用于验签 |
| Registry | `GET /p2p/registry?since_version=` | 数据集定义（列/filters/schema_version/shard_dimensions/p2p_status） |
| Manifest | `GET /p2p/manifest?dataset=&since_version=` | 分片清单（shard_id/dim/revision/piece_hash/merkle/lineage/status）+ deltas + watermarks，带 Ed25519 签名 |
| 注册 | `POST /p2p/peer/register` | 入参 `{platform, app_version, nat_type?, endpoint?}`；返回 `{peer_id, peer_key, token, expires_at}`。peer_key 存凭据服务 |
| 心跳 | `POST /p2p/peer/heartbeat` | 入参 `{peer_id, token, endpoint, holds[], watermark{}, stats{}}`；返回 `{registry_version, watermarks, revocations[], revocation_seq, assign[], token?, expires_at?, revoked}` |
| License | 随心跳续发；`POST /p2p/license/refresh` 可即时重发 | JWT 风格 claims：`{sub, scope[], verified, iat, exp(72h), jti}` |
| Piece | `GET /p2p/piece/{dataset}/{dim_key}/{dim_hash}/r{rev}/{i}` | 需 token；支持 Range；`X-Piece-Sha256`；失败换源 |
| 中转 | `GET /p2p/relay?peer=&shard=&piece=` | 本机不可直连对端时经 Origin 中转（阶段 1） |
| 查询（peer→peer） | `POST /p2p/query`（peer 面） | 入参 QUERY_JSON + `hop:1`；响应 2.3 信封 |
| Ingest | `POST /p2p/ingest/events` | 批量 events，202 即收 |

QUERY_JSON（三处共用，字段白名单来自 Registry）：

```json
{"dataset":"enterprise","filters":{"city":"广州"},"limit":200,"scene":"找广州五金门店线索"}
```

响应行必须带：`id`（去重锚点，不得改写）、业务列、`prov_type`、`prov_ts`。
Ingest 事件：

```json
{"event_id":"uuid","dataset":"enterprise","op":"insert|upsert",
 "natural_key":"企业名称+website","payload":{...},"ts":1701234567,
 "provenance":{"source_type":"self_operated|public_web|user_consented|licensed_db|own_business",
  "collection_method":"说明","source_urls":["..."],"legal_confirm":true,"declared_at":1701234567}}
```

分片文件：SQLite，1 MiB piece，piece 哈希与 Merkle 根来自 Manifest；文件不可变，只换 revision；`lineage.parent` 表示拆分/合并来源。

## 5. 核心模块任务卡

### 5.1 state.db（shard-store.ts 负责）

`node:sqlite` DatabaseSync，WAL。表：

| 表 | 关键列 | 用途 |
|---|---|---|
| `shards` | shard_id PK, dataset, revision, rows, bytes, status(active/swapping/deprecated), path, sqlite_sha256 | 本地库存与路由表 |
| `dataset_watermark` | dataset PK, manifest_version, delta_seq, registry_version | 同步水位 |
| `deltas_seen` | dataset+seq PK | 已消费 delta |
| `download_queue` | shard_id+revision PK, piece_bitmap BLOB, sources TEXT, priority, state | 断点续传 |
| `peers_cache` | peer_id PK, endpoint, health, last_seen, queryable | Placement 缓存 |
| `placements` | shard_id+peer_id PK, health, updated_at | 路由候选 |
| `revocations` | peer_id PK, seen_at, revocation_seq | 吊销缓存 |
| `inbox` | id PK, event_id UNIQUE, dataset, payload_json, provenance_json, status(queued/sent/failed), error, created_at, sent_at | 离线可写上报队列 |
| `stats` | day PK, served_q, sent_bytes, recv_bytes, challenges_ok/fail, online_s | 服务统计（应答率/在线率口径） |

### 5.2 shard-store 与下载器（shard-store.ts / p2p/downloader.ts）

- 分片目录按 `shards/{dataset}/{dim_key}/{dim_hash}/r{rev}.sqlite` 布局；`DatabaseSync({readOnly:true})` 打开（参考 knowledge 插件）。
- 下载流程：Manifest → 目标 shard/revision → 若本地有更高 revision 且 active 则跳过；否则建 download_queue（piece_bitmap 落库）→ 多源方案 `[placement 中健康且可达 peer(s) 排序, origin]` 按 piece 并行竞速（并发 ≤4）→ 每 piece 校验 sha256（失败换源重试，3 次后记坏源）→ 全片校验 sqlite_sha256/Merkle → 原子切换：`status=swapping` → 本地路由切到新句柄 → 旧 revision 标 deprecated → 触发 GC。
- 首次领取时向 Origin 拉取 `wm_{peer_id}.sqlite` overlay 并落盘（ATTACH 用）。
- 续传：进程重启从 piece_bitmap 恢复。

### 5.3 查询引擎（engine.ts）

- 入参 QUERY_JSON（已过闸门）；按 Registry 的 `filter_fields` 白名单拼**参数化 SQL**（禁止字符串拼接注入）；LIKE 模糊匹配，数值字段按类型转换。
- 数据源：命中片的 Base sqlite `ATTACH` 最新 Delta sqlite（文件名由 Manifest 水位决定）→ `LEFT JOIN` 覆盖：delta 同 id upsert 覆盖 Base，`op=tombstone` 过滤；`limit` 1~2000；响应补 `prov_type/prov_ts/served_by/data_version`。
- FTS5：Builder 已建 `fts` 表（unicode61）；自由词过滤优先 FTS5，其余走列索引。
- 配额：查询并发 ≤2、QPS ≤5（可调）；超限返回 `P2P_QUOTA_EXCEEDED`（**这是配额而非暂停**，不违背"在线即做种"）。
- 本机查询若命中"要求敏感补全/新鲜度 strict"：直接走官方 API（带本机凭据），不经 P2P。

### 5.4 准入闸门（service.ts）

- 所有对外查询入口（owner API、peer 面、MCP、工具）统一进 service：先验自身 token 状态（有效 + 未吊销 + 未被 Origin 标记 revoked）→ 无效直接抛 `P2P_NO_LICENSE`，**不降级**。
- peer 面额外验请求方 token（Ed25519 本地验签 + 过期 + revocation 缓存 + scope）。
- 错误对象带可操作指引文案（locale 化）："接入共享网络后可查询；或改用官方 API"。
- 本机文件直读无法阻止——属已知边界，靠 watermarks/台账追溯，文档如实声明。

### 5.5 做种与 peer-facing 服务（p2p/server.ts）

- 独立监听端口（默认建议 47654，0.0.0.0 可配；NAT 场景可只用 relay）。owner API 建议 47653 且仅 127.0.0.1。
- 服务能力：piece 下载（Range + 限速，默认 512KB/s，可调）、`POST /p2p/query` 联机查询（scene 必填、limit ≤2000、禁止 depth 翻页枚举）、`POST /p2p/ingest/events` 不在此面（上报只走本机→Origin）。
- 请求方 token scope 校验：下载需 download，查询需 query；所有应答经过 `p2p/watermark.ts` 注入结果水印。
- 只应答自己 `holds` 声明的片；撤销声明后立即 `P2P_SHARD_NOT_HELD`。
- 配额拒绝记入 stats，但不视为"拒答失败"（配额上限内的拒绝属于合法服务）。

### 5.6 同步循环（sync.ts）

挂到 insight 现有每分钟 tick（复用既有定时器）：

```
tick():
 1. 未注册 → 有 peer_key 则 heartbeat，否则等待用户入网/或 bootstrap 自动注册
 2. heartbeat（60s 节流）→ 应用 registry_version/watermarks/revocations/assign/token
 3. registry 变化 → 拉 diff → 更新本地数据集/字段（新数据集面板自动出现）
 4. 每数据集水位比对 → 拉 manifest diff → 入队缺失 delta/新 revision
 5. 下载队列推进（piece 并发竞速，见 5.2）
 6. 拓扑事件处理：
    - revision 更新：下载新片→原子切换→旧片 GC
    - 拆分/合并（lineage）：原子处理——下齐 children→校验→路由表切换→删 parent
 7. assign 补种任务：按建议入队（拒做不罚，但记录）
 8. 磁盘配额（默认 2GB，可调）：余量不足按"最久未查询、非声明持有"回收；**已声明持有且被 assign 的片不自动回收**；无法保住时走"释放声明"上报（宽限 7 天保留权限）
 9. 清理已消费 delta、过期缓存、stats 聚合
```

- 挑战应答：接收 Origin 挑战（心跳响应携带或独立接口）→ 对指定 shard/piece 计算哈希应答；失败累计触发本地状态标记（自行上报，不静默）。
- 设备休眠/断网 = 离线：心跳停止，无需上报；恢复后按水位补拉。
- 禁做项：不得实现用户可选的"暂停做种/仅空闲做种"开关；如需降低负担只下调配额参数（QPS/带宽），义务不变。

### 5.7 Ingest 客户端（ingest.ts）

- 数据来源四处：insight 采集产物、用户面板手工录入/CSV 导入、营销工具沉淀、Agent 会话产出——统一先入 `inbox`（含 event_id、payload、provenance），**离线可写**。
- 上报：tick 内批量（≤200 条/批）`POST /p2p/ingest/events`，202 后标 sent；4xx 按错误码处理（`P2P_DECLARATION_MISSING` 退回让用户补声明）。
- provenance 必填校验在 UI/工具层做：`source_type` 枚举、一句话说明、`legal_confirm` 勾选；未完成不得入队。采集器来源可预填（如 `public_web` + 页面 URL），用户可改。
- 默认策略：采集数据**不自动上报**，面板开关"将我的采集数据贡献到共享网络"默认关；开启时明示"贡献数据可换全量查询权限"。

### 5.8 面板「大数据」页签（panel/）

- 内容：数据集列表（来自 Registry，动态渲染 label/列/筛选项）→ 分片覆盖与版本（本地/全网副本数）→ 下载管理（队列/进度/配额）→ 网络状态（token、在线、被查询次数、上传量、健康分）→ 声明与上报（inbox、回流开关）。
- 新数据集/新字段出现时无需改前端代码——按 Registry 渲染即可（对应原则 7）。
- 入网/退出流程：入网 = 注册 + 首片下载（默认推荐副本最少 1~3 片）→ 通过首轮存储挑战 → 临时 token；退出 = 吊销 token + 删除本地分片或保留但放弃联机身份（面板明确二选一）。
- 文案全走 locale；不得出现"平台下发数据"表述，统一"共享数据集/成员贡献"。

### 5.9 Agent 工具与技能（tools.ts / skill 段）

新增工具（注册进宿主 Agent，形状遵循包 README Model Experience 要求）：

| 工具 | 入参 | 说明 |
|---|---|---|
| `bigdata_datasets` | — | 列 Registry：数据集、字段、分片覆盖、水位、本机状态 |
| `bigdata_query` | `{dataset, filters, limit, scene}` | 经 service（闸门+配额）；返回行数据（含 id/prov 列） |
| `bigdata_shard_status` | — | 库存量、token、健康分、下载队列、待补种 |
| `bigdata_report` | `{dataset, rows[], provenance}` | 入 inbox；声明不全即报错指引 |
| `bigdata_network_stats` | — | 网络规模与副本分布聚合值（无 peer 实名） |

- 工具结果紧凑，错误必须可操作（对应仓库"错误必须可行动"要求）；不自动注入分片原始数据进上下文。
- skill：在现有 `awbotdsh-insight` 技能中追加"大数据"段：探测→配置→查询→（可选）贡献→分析；并写清"无贡献不可查询"。

### 5.10 MCP 服务面（mcp.ts）

- 独立路由 `/mcp`（Streamable HTTP），**默认只绑 127.0.0.1**；工具清单：`bigdata_datasets / bigdata_query / bigdata_shard_status / bigdata_report / bigdata_network_stats`（与 Cordis 工具同一 service 方法）。
- 闸门复用在 service 层：MCP 不做第二套权限逻辑；无 token 时返回 tool error（含指引）。
- 结果水印同样命中 MCP 出口。
- 跨机 MCP 不在本版范围（见 9 非目标）。

### 5.11 对 OEM 营销工具的接口契约（供后端对接，插件只提供被调接口）

- **本机服务 API（owner 面）**：`POST http://127.0.0.1:{owner_port}/bigdata/query`，body 即 QUERY_JSON；响应 `{status,data,total,total_capped,served_by,data_version,dataset}`。
- **配对凭据**：OEM backend 与本插件同机部署时，安装期配对——插件签发 loopback 专用配对密钥（设备 token 的从属凭据，仅 127.0.0.1 有效），后端配置保存。未配对/未入网 → 401 `P2P_NO_LICENSE`，后端路由器切官方 API。
- **探活**：`GET /bigdata/status` → `{joined, token_valid, datasets_cached, listen_ok}`，后端据此决定是否尝试本机跳。
- 后端路由行为（另一任务实现，不在本包）：`bigdata-upstream.client.ts` → hop1 本机插件、hop2 官方 API（官方内部已 p2p_first），`BIGDATA_QUERY_MODE: auto|upstream` 回滚；任务记录 `served_by/data_version`。
- 数据集动态化：后端代理 `GET /p2p/registry` 提供 `/bigdata/registry`，前端页签按 Registry 渲染；`BIGDATA_DATASETS` 仅作启动兜底。

## 6. 分期计划（与 Origin 侧同步）

| 阶段 | 插件交付 | 依赖 Origin |
|---|---|---|
| **P1** | state.db + shard-store + 下载器（仅 Origin 源）+ engine（仅 Base 片）+ 闸门（token 硬拒，无网络则全部拒绝）+ 面板基础页签 + Registry/Manifest 客户端 + 本机 owner API。无做种、无联机。 | Registry/Manifest/公钥端点 + 片可下载 |
| **P2** | peer-facing 监听（piece 服务+限流）+ 多源竞速下载 + 心跳/Placement 客户端/补种任务 + delta 拉取与 Base+Delta 合并 + 换版/拆分/GC + 联机查询 `POST /p2p/query` + 结果水印。 | 心跳/Placement/relay/delta 发布 |
| **P3** | ingest 客户端 + inbox + 面板回流开关 + 双向声明 UI + 吊销缓存 + 挑战应答 + MCP 面 + Agent 工具/技能全量。 | Ingest 管道/吊销增量/takedown |
| **P4** | bootstrap.json 内置消费 + gossip 转发（delta/manifest 互传）+ 打洞对接（如有 QUIC 方案）。 | Bootstrap 快照/gossip 原始体 |

## 7. 测试与验收

- **单测（vitest，100% 覆盖率门）**：state.db 迁移、下载器 piece 校验/换源/续传（本地 HTTP 桩）、engine 的 Base+Delta 覆盖与墓碑过滤、闸门（无 token 硬拒且不降级）、配额、ingest 声明校验、水印注入幂等。
- **REAL-composition**：按 `packages/AGENTS.md` 要求，产品可见插件需真实 composition 测试（boot 测试 cordis.yml，外部服务打桩 Origin）；工具/面板输出进模型/用户可见面的变化补快照。
- **GUI**：`pnpm run test:gui`；面板可见输出变化跑 `DSH_SNAPSHOT=replay pnpm run test:web`。
- **端到端验收**（配合 Origin P2 测试网）：
  1. 新装终端从 0 到拿到有效 token ≤10 分钟；
  2. 第二个终端下载同片时 Origin 出口 ≤首片×1.2（证明 peer 来源生效）；
  3. kill 首端后，第二端查询余量充足（副本跟随/回源）；
  4. 无 token 状态调用本机 owner API / MCP / peer query 全部拒绝且指引正确；
  5. 一条 inbox 事件从提交到全网可查 ≤15 分钟；
  6. 分片从 1 万行灌到 60 万行的拆分场景，终端零人工干预完成跟随，查询无空窗。

## 8. 安全与隐私边界（如实声明进 README / Known Limitations）

1. 分片为本地明文 SQLite，无法技术阻止用户自行读取导出；控制手段是闸门（无贡献不可索取）+ 双水印 + Origin 台账追溯，属事后处置而非事前阻止。
2. 网络层匿名：只有匿名 peer_id 对外；peer_key/token 存凭据服务；日志与工具输出不得出现实名。
3. 结果水印算法与 Origin 共用（定义以 Origin 文档 5.6 为准），本地注入必须可被 Origin 台账反解，不得自行发挥。
4. 数据来源与用途声明是合规底线：任何绕过声明直接上报/查询的入口都视为缺陷。
5. 插件不得实现"暂停/仅空闲做种"；离线（进程停止/休眠/断网）不视为违约。

## 9. 已知取舍与非目标

- 非目标：跨机 MCP（v1 仅 loopback）；WebRTC/QUIC 打洞客户端实现（P4 评估）；多用户共享一台设备的分身份准入；分片内敏感字段裁剪（已定不做，价值全量保留）。
- `store.json` 现有 2 万行滚动上限不适用于大数据域——大数据数据只进 `bigdata/state.db` 与分片文件。
- 现有 insight README "不连接企业平台"的定位表述必须同 PR 更新为"本机为主 + 共享网络 + 官方兜底"，Model Experience 与 Known Limitations 同步。

## 10. 待决参数（实施时取默认，留配置）

| 参数 | 建议默认 | 说明 |
|---|---|---|
| owner API 端口 | 47653（127.0.0.1） | OEM 配对使用 |
| peer 端口 | 47654（可配 0.0.0.0） | NAT 下可仅走 relay |
| 磁盘配额 | 2 GB | 超出按规则回收/申报 |
| 查询并发 / QPS | 2 / 5 | 配额非暂停 |
| 上传限速 | 512 KB/s | 可调，不得设为 0 |
| 心跳周期 | 60 s | 与 insight tick 对齐 |
| 初始推荐片数 | 1~3 | 副本最少/最新优先 |

## 11. 风险清单

| 风险 | 应对 |
|---|---|
| NAT 导致联机不可达，P2P 命中率低 | relay 保功能；不可达 peer 只作下载源；命中率作为爬坡指标 |
| node:sqlite FTS5 在个别平台异常 | 启动探测（参考 knowledge 插件写法），失败降级列匹配并上报 |
| 同步循环与现有采集 tick 争用 | 分批限速执行；下载/哈希放微任务队列，不阻塞 tick |
| 分片磁盘增长失控 | 配额 + GC + 释放声明通道；面板可见占用 |
| 闸门被"本机文件直读"绕过 | 已知边界：靠水印与台账追溯，README 如实声明 |
| 旧版插件遇到新 schema | 忽略未知列/数据集；schema 主版本升级提示升级插件，查询滑落官方 API |

## 附：协议增量（2026-12-04）——维度桶分片

- Registry 的每个数据集新增 `dimension_buckets`（如 `{"city": 256}`）与 `bucket_algo: "crc32%N"`。
- 带桶维度的分片：`dim.raw` 为桶号（整数），`dim.value` 形如 `#37`；路由时先按
  `crc32(utf8(value)) % N`（Node: `zlib.crc32`）计算桶，再匹配 `dim.raw`，片内仍用原字段过滤（语义不变）。
- 单数据集分片数上限 5000（Origin 侧护栏）；插件侧不要把"桶"当作字段值展示，展示语义仍用 Registry 的 `shard_dimensions`。
- 城市等高频过滤字段必须走桶路由（不要遍历全部分片）；非维度筛选仍回退官方通道。

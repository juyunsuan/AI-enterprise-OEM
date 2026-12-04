# 小世界数字云盘与 P2P 资产分发方案

> 状态：方案（待评审，未改代码）
> 范围：`awbotdsh-client/packages/client/awbotdsh-small-world`
> 结论：不新建第二套 P2P。云盘资产复用智慧分析的 piece 调度/做种/令牌/准入内核，点对点连接与中继复用直播的 WebRTC 信令、ICE 与拓扑；小世界现有内容寻址存储继续作为唯一的字节落点。

## 1. 目标与非目标

### 1.1 目标

1. 把小世界「文件与数字资产」升级为「数字云盘」：文件夹、版本、分享、回收站、配额、下载进度与来源展示。
2. 云盘数字资产支持 P2P 下载：多源分片、逐片校验、断点续传、坏源切换；直连失败时可走源站或中继。
3. 实现「你开放让别人下载，你下载别人才足够快」的互惠机制：做种状态、服务量与下载优先级/并发/来源数挂钩，而不是无条件限速或无条件放开。
4. 复用现有代码与协议：智慧分析的 `p2p/downloader.ts`、`p2p/server.ts`、`p2p/token.ts`、`license.ts`、`shard-store.ts`；直播的 `live.js` 信令、`topology.js` 中继拓扑、`local-http.js` 的 ICE 下发；小世界的 `FileStore`、`LocalDht`、IPv6 校验。
5. 保持小世界本地优先：平台不保存云盘正文；公开分享可被 DHT 索引，私有分享默认不广播。

### 1.2 非目标

- 不做 Dropbox 式多端双向同步；v1 只做「所有者上传/管理，访客或成员下载」。
- 不做跨租户的私有文件搜索；不做平台侧正文存储或转码。
- 不改直播媒体链路、不引入 SFU；直播只提供可复用的信令/ICE/拓扑能力。
- 不把企业后台的 `AssetFolder` 数字资产体系搬进小世界；两套数据面保持隔离，只共享设计思路。
- v1 不依赖平台信用分也能成立；平台信用分只作为 P3 的可选增强。

## 2. 现状与可复用底座

### 2.1 小世界现状

| 能力 | 现有实现 | 现状 |
|---|---|---|
| 文件字节存储 | `runtime/lib/files.js` 的 `FileStore` | 内容寻址：`objects/{sha256}`，按 sha256 去重，`ref_count` 引用计数，路径穿越与符号链接防护，`parseRange` 支持 Range |
| 文件元数据 | `runtime/migrations/001_initial.sql` 的 `files`、`content_assets` | `files` 是 blob 层；`content_assets` 把 blob 关联到博客/相册内容 |
| 本地公开服务 | `runtime/lib/local-http.js` | 绑定全局单播 IPv6；已提供 `/api/files`、文件 Range 下载、访客只读页 |
| 直播信令 | `runtime/lib/live.js` 的 `LiveSignaling` | `live_sessions` + `live_signals` 邮箱，转发的 kind 为 `offer/answer/ice/leave`；仅允许观众在 CALL 模式下互发 |
| 直播连接 | `src/client/index.tsx`、`runtime/web/app.js`、`runtime/web/call.js` | 浏览器侧 `RTCPeerConnection`，ICE servers 由 `/api/live` 下发；当前直连为主，跨 NAT 不保证 |
| 中继拓扑 | `runtime/lib/topology.js` | 按实测上行计算 root/child 容量，生成 3 层、最多 32 个中继、每节点 4 个观众的预算；尚未产品化成完整中继树 |
| 分布式索引 | `runtime/lib/local-dht.js` | Ed25519 签名信封 gossip；已有 `world/blog/album/live/chat/searchdoc` 六类记录与配额 |
| IPv6 判定 | `runtime/lib/network.js`、`src/ipv6-gate.ts` | 只接受全局单播 IPv6，拒绝私网、凭据、路径与重定向 |
| 身份与凭据 | `src/vault.ts` | Ed25519 社交身份、Windows DPAPI 凭据文件；密钥不进入 SQLite/备份 |

结论：小世界已经具备「内容寻址 + 本地 HTTP + WebRTC 信令 + DHT 索引 + IPv6 入口」，缺的是「分片清单、piece 调度、做种服务、互惠账本、云盘视图」。前四项在智慧分析里已经实现。

### 2.2 智慧分析 P2P 可复用件

| 能力 | 代码落点 | 可复用方式 |
|---|---|---|
| piece 级多源竞速、sha256 校验、坏源重试、断点续传 | `awbotdsh-client/packages/client/awbotdsh-insight/src/bigdata/p2p/downloader.ts` | 把调度器抽成与存储无关的 `PieceScheduler`；`PieceSource.fetch(index)` 已天然支持 HTTP 之外的传输 |
| 分片清单与 Merkle 根 | `.../bigdata/p2p/crypto.ts`、`.../bigdata/types.ts` | 复用清单/哈希算法；云盘文件版本生成同样的 piece 清单 |
| 做种/下载服务、令牌验签、上传限速、Range | `.../bigdata/p2p/server.ts` | 把 `PeerServer` 泛化为 `PieceServer`，路由前缀可配置；鉴权、限速、`X-Piece-Sha256` 原样保留 |
| 令牌与请求方 scope | `.../bigdata/p2p/token.ts` | 复用 Ed25519 三段式令牌验签；云盘能力令牌换 claim 结构，不换验签实现 |
| 准入闸门 | `.../bigdata/license.ts` | 把 `LicenseGate` 抽象为 `ContributionGate`；云盘实现「做种状态 + 服务账本 + 心跳」判定 |
| 分片库存与原子落盘 | `.../bigdata/shard-store.ts` | 抽出 `PieceStore` 接口；智慧分析用 SQLite 实现，云盘用 `FileStore` 适配 |
| 心跳/注册/清单/中继客户端 | `.../bigdata/p2p/protocol-client.ts`、`sync.ts`、`registry.ts` | 云盘 v1 不需要完整 Origin；只复用「签名清单 + 心跳 + 中继」的形状，来源换成所有者/DHT |
| IPv6 校验 | `.../bigdata/ipv6-gate.ts` | 与 `runtime/lib/network.js` 合并为共享判定，避免两套 |

智慧分析已经验证了「无贡献不得索取」：`license.ts` 的 `evaluate()` 把持有分片、完整性复核、做种监听、心跳新鲜、令牌有效作为联机权限的必要条件，且不接受调用方自报状态。云盘把「持有分片」换成「正在共享的文件」，把「查询」换成「下载」。

### 2.3 直播 P2P 可复用件

| 能力 | 代码落点 | 云盘复用方式 |
|---|---|---|
| SDP/ICE 邮箱 | `runtime/lib/live.js` | 抽成 `SignalMailbox`，新增 `purpose=TRANSFER`；offer/answer/ice 的消息形状不变 |
| 浏览器 `RTCPeerConnection` | `src/client/index.tsx`、`runtime/web/call.js` | 复用 ICE 配置与连接建立流程；云盘只加 DataChannel，不碰媒体轨道 |
| ICE 下发 | `runtime/lib/local-http.js` 的 `/api/live` | 云盘沿用同一份 ICE 配置；无 TURN 时自动回退 HTTP |
| 中继容量/拓扑 | `runtime/lib/topology.js` | 复用 `effectiveUplink`、`rootRelayCount`、`childRelayCount`；资产 swarm 用同一套上行预算决定是否愿意当中继 |
| 访客只读页 | `runtime/web/app.js`、`runtime/web/live.js` | 新增云盘访客下载页；只读、无登录、凭能力链接访问 |
| 跨 NAT 中继（可选） | `services/awbot-remote/src/ice.ts`、`src/gateway.ts` | 已部署该服务时，云盘可把它作为 TURN/信令中继；未部署则只用直连 + 源站 |

结论：直播解决「怎么连」，智慧分析解决「怎么分片、怎么验、怎么准入」。云盘只需要把两者接起来，并补上云盘模型与互惠账本。

### 2.4 复用结论

```
云盘控制面：小世界 DHT / 分享链接 / 所有者清单
云盘数据面：智慧分析 PieceScheduler + PieceServer（HTTP）
           直播 SignalMailbox + RTCPeerConnection DataChannel（直连）
           可选：awbot-remote / 平台 relay（跨 NAT）
云盘账本：  服务字节、下载字节、做种时长、挑战结果
云盘闸门：  当前做种状态 + 可用性 + 账本 -> 来源数/并发/限速
```

明确禁止的重复造轮子：

- 不再写第二套分片下载器、piece 校验器、令牌验签器、Range 文件服务。
- 不再写第二套 IPv6 公网判定、DHT gossip、内容寻址存储。
- 不再写第二套 WebRTC 连接建立与 ICE 获取；直播的信令邮箱只做「泛化」，不做「复制」。

## 3. 总体架构

```
                         ┌──────────────────────────────┐
                         │ 小世界「数字云盘」面板        │
                         │ 文件夹/版本/分享/下载/做种    │
                         └──────────────┬───────────────┘
                                        │
              ┌─────────────────────────┼─────────────────────────┐
              │                         │                         │
       ┌──────▼──────┐          ┌───────▼────────┐        ┌───────▼────────┐
       │ DriveStore  │          │ SignalMailbox  │        │ PieceScheduler │
       │ 虚拟文件夹  │          │ 直播信令泛化   │        │ 智慧分析调度器 │
       │ 版本/分享   │          │ purpose=TRANSFER│       │ 多源/续传/校验 │
       └──────┬──────┘          └───────┬────────┘        └───────┬────────┘
              │                         │                         │
       ┌──────▼──────┐          ┌───────▼────────┐        ┌───────▼────────┐
       │ FileStore   │          │ WebRTC DataCh. │        │ HTTP Piece     │
       │ 内容寻址    │◄─────────┤ 直连传输        │        │ 源站/中继       │
       │ objects/sha │          └───────┬────────┘        └───────┬────────┘
       └──────┬──────┘                  │                         │
              │                  ┌──────▼────────┐        ┌───────▼────────┐
              │                  │ ICE/TURN/relay│        │ PeerServer     │
              │                  │ 直播/awbot-   │        │ 令牌/限速/Range│
              │                  │ remote        │        └───────┬────────┘
              │                  └───────────────┘                │
              │                                                   │
       ┌──────▼───────────────────────────────────────────────────▼──────┐
       │ ContributionGate + CreditLedger                                  │
       │ 做种事实、服务字节、下载字节、比率、等级、挑战结果、吊销           │
       └─────────────────────────────────────────────────────────────────┘
```

角色：

- **所有者（owner）**：本机持有原始 blob，生成签名清单，决定哪些文件允许 P2P 分享，并作为源站与做种节点。
- **下载者（leecher）**：凭分享链接或 DHT 记录获取清单，从多个来源拉取 piece；下载完成后可选择继续做种。
- **中继（relay）**：直连失败的兜底；只转发密文/分片，不落正文。优先用已部署的 `awbot-remote` 或平台中继，其次用直播拓扑内的自愿节点。

来源优先级（从高到低）：

1. 本机已缓存且校验通过的版本；
2. 互惠余额为正、在线且声明持有的 peer；
3. 中性 peer（新节点，走 optimistic unchoke 小额试传）；
4. 所有者源站（IPv6 HTTP）；
5. 中继（只在中继可用且分享策略允许时）。

## 4. 数字云盘模型

### 4.1 分层原则

- **blob 层不变**：继续使用 `FileStore` 的 `objects/{sha256}`。同一个内容只存一份，版本只增加引用。
- **展示层新增**：云盘条目、虚拟文件夹、版本、分享、回收站与配额。移动/重命名/多文件夹归档只改元数据，不移动字节。
- **内容层兼容**：`content_assets` 继续服务博客/相册；云盘条目可以引用同一个 `file_id`，不复制文件。

### 4.2 建议表结构

> 实现细节以迁移文件为准；这里只定语义，不把表结构当作对外契约。

| 表 | 关键字段 | 语义 |
|---|---|---|
| `drive_folders` | `id, parent_id, name, created_at, updated_at, deleted_at` | 文件夹树；`parent_id` 为空表示根 |
| `drive_items` | `id, folder_id, file_id, name, mime, size, version, created_at, updated_at, trashed_at` | 云盘条目；同一 `file_id` 可被多个条目引用 |
| `drive_versions` | `item_id, version, file_id, size, manifest_json, created_at` | 不可变版本；`file_id` 指向 blob，`manifest_json` 存 piece 清单摘要 |
| `drive_shares` | `id, item_id, version, token_hash, scope, expires_at, max_downloads, allow_p2p, encrypted, created_at, revoked_at` | 分享能力；`token_hash` 只存哈希，不存明文令牌 |
| `p2p_assets` | `file_id, version, size, declared, verified_at, last_served_at, priority` | 本机做种声明；只有 `declared=1` 且校验通过的条目才计入贡献 |
| `p2p_peers` | `peer_id, world_id, endpoint, nat_type, last_seen, capabilities, reputation` | 已知 peer；不存实名 |
| `p2p_credit` | `peer_id, served_bytes, downloaded_bytes, ratio, tier, last_seed_at, updated_at` | 对等互惠账本；按 peer 维度 |
| `p2p_transfers` | `id, direction, file_id, version, peer_id, piece_bitmap, piece_count, bytes, state, error, started_at, updated_at` | 下载/上传任务与断点 |
| `p2p_challenges` | `id, peer_id, file_id, piece_index, nonce, sent_at, answered_at, ok` | 做种真实性挑战 |
| `signal_sessions` | `id, purpose, state, created_at, ended_at` | 泛化后的信令会话；`purpose` 为 `LIVE/CALL/TRANSFER` |
| `signal_messages` | `session_id, sender, recipient, kind, payload_json, seq` | 从 `live_signals` 泛化；直播继续用同一套 |

`live_sessions/live_signals` 不直接删除：先新增泛化表，直播路径双写或视图兼容，确认无回归后再迁移。这样直播的历史会话与现有接口不受影响。

### 4.3 版本与清单

- 每次上传/替换生成一个新版本；`drive_versions` 不可变。
- 清单包含：`file_id`、`version`、`size`、`mime`、`piece_size`、`piece_count`、`merkle_root`、逐片 sha256、`expires_at`、分享策略。
- 清单由所有者 Ed25519 身份签名；下载者先验签，再按清单哈希校验 piece。清单里的哈希是唯一正确性来源，任何源自报的哈希都不采信。
- 清单可以内嵌在分享链接的载荷里（小文件），也可以由所有者的本地 HTTP/DHT 提供（大文件）。

### 4.4 迁移

1. 新建 `drive_folders` 的根文件夹「我的云盘」。
2. 把现有 `files` 中未被 `content_assets` 引用的条目挂到根；已被引用的条目保留原关联，同时在云盘里生成只读条目，避免博客/相册断链。
3. 旧「文件与数字资产」页签改为云盘视图；`files` 表继续存在，作为 blob 索引。
4. 备份/恢复继续复制 `files/` 目录；新增 `drive_*` 与 `p2p_*` 表随 SQLite 备份一起走。恢复时先校验 blob 哈希，再重建清单。

### 4.5 文件补充信息与搜索（已落地首版）

云盘条目除文件名/大小/MIME 外，增加一层可选的媒体补充信息，用于音乐、影视、电子书等内容的检索与筛选。

**元数据字段**（`drive_metadata`）：

| 字段 | 用途 |
|---|---|
| `media_kind` | `audio/video/image/document/archive/other`；导入时按 MIME 推断，可手动修正 |
| `title` | 展示标题；默认取文件名 |
| `description` | 简介/备注 |
| `creator` | 艺人、导演、作者、演员等 |
| `album` | 专辑/合集 |
| `category` | 电影、电视剧、动漫、专辑、小说、文档等 |
| `year` | 年份 |
| `duration_ms` | 音频/视频时长 |
| `season` / `episode` | 剧集季/集 |
| `resolution` / `language` | 清晰度、语言 |
| `extra_json` | 预留扩展字段，限制大小 |

**多值标签**（`drive_item_tags`）：

- `kind='genre'` 存题材：剧情、古装、科幻、流行、华语等。
- `kind='tag'` 存通用标签：经典、高分、待看等。
- 每个条目每类最多 20 个，单值最长 40 字；写入时去重。

**搜索与筛选**：

- 关键词覆盖：条目名、标题、简介、艺人/作者、专辑、全部标签；多个空格分词后逐词 AND。
- 结构化筛选：媒体类型、分类、题材、标签、年份、艺人、文件夹、是否包含回收站。
- 排序：名称、创建时间、更新时间、大小、年份；支持升降序。
- 分页：`limit` 1~200，`offset`。
- 分面统计：媒体类型、分类、题材、年份的计数，用于筛选下拉。
- 实现落点：`runtime/lib/drive.js` 的 `setMetadata`、`search`、`facets`；面板 `src/client/drive.tsx`；命令 `small-world:drive` 的 `search/facets/update-metadata/import-base64`。
- 首版导入：面板选择文件后经 base64 交给宿主写入临时文件，再由 `DriveStore` 内容寻址落盘；单文件限制 20 MB。大文件后续走本地 HTTP 上传或直接指定本地路径。

**边界**：

- 元数据只是检索层，不改变 blob 与版本；改标题/分类/标签不产生新版本。
- 搜索只查本地云盘，不跨用户、不泄露到 DHT；公开分享的索引仍只包含分享描述。
- `extra_json` 为后续扩展保留，当前 UI 不直接编辑。

## 5. P2P 下载协议

### 5.1 分片

- 默认 piece 1 MiB，和智慧分析保持一致；WebRTC DataChannel 场景按 64 KiB 帧发送，一个 piece 由 16 帧组成。
- 小文件（≤1 MiB）仍生成 1 个 piece，保证清单结构统一。
- 逐片 sha256 + 整文件 sha256 + Merkle 根；三者任一不一致即拒收。
- 不修改 `FileStore` 的 blob 布局；piece 从 `objects/{sha256}` 按偏移读取，避免复制整文件。

### 5.2 清单获取

- **私有分享**：分享链接本身携带加密后的清单或清单地址；链接 fragment 携带解密密钥，服务端与中继看不到。
- **公开分享**：所有者把签名清单摘要发布到 DHT 的 `asset` 记录；记录只含 `shareId`、`fileSha256`、`version`、`pieceCount`、`endpoint` 与策略，不含文件名/正文。
- 清单缓存到 `drive_versions.manifest_json`；过期后重新向所有者拉取，不信任过期缓存。

### 5.3 传输通道

| 通道 | 何时使用 | 复用 |
|---|---|---|
| WebRTC DataChannel | 双方都在线，ICE 可打通；优先用于浏览器访客与桌面端 | 直播 `SignalMailbox` + `RTCPeerConnection` + ICE 配置 |
| HTTP IPv6 | DataChannel 超时或对端只提供 HTTP；所有者/中继可达 | `PeerServer` 的令牌鉴权、Range、`X-Piece-Sha256`、限速 |
| 中继 | 双方均不可直连，且分享允许中继 | `awbot-remote` / 平台 relay / 直播拓扑中的自愿中继；只转发密文或分片 |

DataChannel 帧格式建议：

```
[4B magic][1B type][2B flags][8B pieceIndex][4B offset][4B length][payload]
type: 1=DATA, 2=REQUEST, 3=ACK, 4=ERROR
```

- `ordered=true`、可靠传输；用 `bufferedAmount` 与 `bufferedAmountLowThreshold` 做背压。
- 每个来源一条 DataChannel；多来源并行时由 `PieceScheduler` 分配 piece，避免重复拉取。
- 传输层不解释文件内容；哈希校验在调度器完成。

HTTP 通道沿用智慧分析的 piece 语义：请求方 scope 为 `download`，响应带 `X-Piece-Sha256` 与 `Accept-Ranges`；服务端只应答自己声明持有的 piece，撤销声明立即拒绝。

### 5.4 调度与校验

直接复用 `downloader.ts` 的调度逻辑，只把来源适配成 `PieceSource`：

```
PieceSource = {
  label: string
  fetch(index: number): Promise<{ body: Buffer, sha256: string }>
}
```

- `HttpPieceSource`：包一层 `fetch`，读 `X-Piece-Sha256`。
- `WebRtcPieceSource`：向 DataChannel 发送 REQUEST，等待 DATA/ACK，按 piece 聚合。
- `RelayPieceSource`：走中继，语义同 HTTP。
- 调度器保留：piece bitmap、并发上限、每片重试、坏源标记、临时文件、原子 rename、进程重启续传。
- 校验失败：该来源本次 piece 记失败；连续 N 次失败拉黑一段时间；换源重试；全源失败才判定任务失败。

### 5.5 加密与私有分享

- 公开分享：内容可按现有 HTTP 明文提供；分享者需明确知道这是公开可访问的。
- 私有分享：默认开启内容加密。清单里的哈希针对密文 piece；密钥放在分享链接 fragment（`#key=`），不上传、不入库、不写日志。中继与 peer 只能看到密文。
- WebRTC 本身有 DTLS；加密是给 HTTP/中继兜底用的，不替代传输层安全。
- 分享令牌：所有者签名的能力令牌，绑定 `shareId + version + exp + maxDownloads + scope`；服务端只存令牌哈希；撤销后立即拒绝。

### 5.6 做种与回收

已落地的首版做种闭环：公开且允许 P2P 的分享会在 DHT 中携带一条 `asset` 记录，记录由做种节点自己签名，内容只有「摘要 + 版本 + 分片数 + 端点 + 有效期」，分享令牌本身不入库也不上 DHT；取片方把这条记录当作授权凭证随请求带回，服务端只应答自己签发、仍在有效期、且本地仍存在对应公开 P2P 分享的内容。撤销分享、移入回收站或删除条目都会写墓碑并停止供片。落点在 `runtime/lib/local-dht.js` 的 `publishAssets`/`findAssets`、`runtime/lib/drive.js` 的 `seedableShares`/`seedResolve`/`seedDownload`、`runtime/lib/local-http.js` 的 seed 路由；跨节点用例见 `runtime/test/drive-seed.test.mjs`。私有（加密）分享不进入该公告，待 5.5 的密文分片落地后再接入。

- 下载完成后，如果该条目是「允许 P2P 分享」且用户没有关闭「下载后做种」，把 `p2p_assets.declared` 置 1；否则只保留本地副本，不对外声明。
- 做种只针对用户明确分享的条目，不自动分享私有文件、不上传整个云盘。
- 配额不足时按「最久未访问、非声明持有」回收；已声明持有的条目不得静默删除，必须先撤销声明并提示用户。
- 删除云盘条目时：撤销分享、撤销做种声明、释放 `file_id` 引用；blob 在 `ref_count=0` 后由 GC 清理。

## 6. 互惠机制：先开放，才够快

### 6.1 原则

1. **开放的定义**：条目被分享且 `allow_p2p=1`，本机在线并实际对外提供校验通过的 piece；只有声明的文件计入贡献，私有文件不算。
2. **快慢由来源数与并发决定**：未做种不是完全断网，而是只能走源站/中继，且来源数与并发受限；做种后解锁 peer 来源、更高并发与更好调度。
3. **本机可验证**：账本只统计真实发生的 piece 请求与校验结果，不接受调用方自报。
4. **对等 tit-for-tat**：每个 peer 维护「我服务给它 / 它服务给我」的余额；优先从有正余额的 peer 拉取，优先服务给有正余额的 peer。
5. **冷启动允许**：新节点有小数量的 optimistic 试传与试用额度，避免永远无法开始。

### 6.2 账本

```
p2p_credit(peer_id):
  served_bytes      本机已向该 peer 提供且被对端确认的字节
  downloaded_bytes  本机从该 peer 下载且校验通过的字节
  ratio             served / max(downloaded, 1)
  tier              L0/L1/L2/L3
  last_seed_at      最近一次有效做种时间
  updated_at
```

`p2p_transfers` 是明细，`p2p_credit` 是按 peer 的汇总；`p2p_challenges` 记录挑战结果。所有计数只累加「piece 哈希通过」的字节，失败/半途而废不计。

### 6.3 等级与速度

| 等级 | 条件 | 可用来源 | 并发 | 说明 |
|---|---|---|---|---|
| L0 未开放 | 未分享、未做种、心跳过期、被吊销、完整性未通过 | 源站/中继 | 低 | 仍可下载，但慢；面板明确提示「开放做种可加速」 |
| L1 已开放 | 至少 1 个共享条目在线做种，心跳新鲜，完整性通过 | 源站 + 中性 peer + 正余额 peer | 中 | 新用户试用期也在此档 |
| L2 稳定贡献 | L1 + ratio ≥ 1（或累计服务达到配置阈值）+ 连续在线达到配置天数 | 全部来源 + 中继优先 | 高 | 可作为优先下载者 |
| L3 中继节点 | L2 + 实测上行足够 + 用户开启中继 opt-in | 全部来源 + 可替他人中继 | 高 | 中继也计入服务量，但只转发密文/分片 |

- 等级只影响「来源数、并发、限速、中继资格」，不改变正确性校验与安全策略。
- 降级：连续 N 天未做种、比率过低、挑战失败、心跳过期或被吊销，降一档；降级不删除本地文件。
- 新用户：L1 试用额度（下载字节或天数，配置决定）；额度用完仍未做种则回 L0，但保留「随时开放即恢复」的入口。
- 「足够快」的验收口径：同一条目、同一网络下，L1/L2 的可用 peer 来源数与并发高于 L0；不承诺绝对带宽。

### 6.4 反作弊

- **哈希即真相**：piece 哈希来自签名清单；服务端/中继自报无效。
- **服务回执**：下载方对每个校验通过的 piece 生成签名回执（`shareId, version, pieceIndex, sha256, bytes, ts`）；提供方汇总回执计入 `served_bytes`。没有回执的传输不计贡献。
- **随机挑战**：对声明做种的 peer，定期抽取 piece 要求返回内容与哈希；失败累计降级。挑战失败不直接删除文件，但停止对外声明。
- **自交易排除**：同一 world/device、同一出口地址前缀内的传输不计入互惠余额，防止刷量。
- **配额与连接上限**：每 peer 并发连接数、请求速率、单次传输上限；超限返回配额错误，不视为违约。
- **Sybil 抑制**：身份使用设备 Ed25519 公钥；同一设备多开共享同一身份；平台绑定是可选项，不是 v1 前提。
- **坏源隔离**：连续哈希失败拉黑一段时间；拉黑列表本地保存，不全网广播。

### 6.5 与智慧分析闸门的差异

| 维度 | 智慧分析 | 云盘 |
|---|---|---|
| 准入 | 无贡献硬拒（`network_allowed=false`） | 分级降速；仅分享策略可设「必须做种才可下载」的硬门槛 |
| 贡献对象 | 数据集分片 | 用户主动分享的文件版本 |
| 账本 | 服务查询数/字节、挑战 | 服务字节/下载字节/做种时长/回执 |
| 发现 | Origin Registry/Manifest | 分享链接 + DHT `asset` 记录 + 所有者端点 |
| 中继 | Origin relay | `awbot-remote` / 平台 relay / 自愿中继 |

云盘不照搬「无贡献硬拒」，因为消费级云盘需要新用户可用；但保留同样的「事实可验证、闸门不接受自报」的原则。

## 7. 安全与隐私

1. **路径安全**：所有读写继续走 `FileStore.resolveWithin`；拒绝绝对路径、`..`、符号链接；云盘条目名只作为展示名，不拼物理路径。
2. **能力令牌**：Ed25519 签名、短有效期、绑定 share/version、scope 限定、可撤销；服务端只存哈希；过期/撤销/超次立即拒绝。
3. **私有分享加密**：默认 AES-256-GCM，密钥在链接 fragment；清单哈希针对密文；中继与 peer 不持有密钥。
4. **DHT 最小暴露**：公开分享只发布 `shareId`、哈希、版本、端点和策略；不发布文件名、目录结构、大小以外的元数据；私有分享默认不发布。
5. **平台边界**：平台不保存云盘正文、不代理媒体；若 P3 引入信用分，只上报哈希、字节数、回执与匿名 peer_id，不上报文件名与内容。
6. **日志**：只记录 `peer_id`、`shareId`、piece 序号、字节数、哈希与错误码；不记录文件内容、密钥、令牌明文。
7. **访客页**：公开分享页只读；私有分享页必须带能力令牌；页面不提供上传、删除、列目录能力。
8. **已知边界**：本机文件系统直读无法在客户端技术层阻止；控制手段是「只分享用户选择的条目 + 能力令牌 + 加密 + 审计」，README 与面板如实说明。

## 8. 代码落点与改造清单

### 8.1 共享内核（已落地）

已新增 `awbotdsh-client/packages/util/p2p-core/`，包名 `@deepseek-ai/dsh-p2p-core`，纯 ESM、零第三方依赖：

```
src/
├── types.ts            清单、piece、令牌、账本、传输接口
├── crypto.ts           sha256、规范化 JSON、Merkle、Ed25519
├── manifest.ts         清单构建/校验、bitmap
├── manifest-file.ts    流式文件清单（大文件不整读）
├── piece-scheduler.ts  来源无关的多源调度、坏源切换、断点
├── file-sink.ts        临时文件落盘、续传截断、原子提交
├── transport.ts        HTTP piece 来源
├── capability.ts       Ed25519 能力令牌
├── credit-ledger.ts    余额、比率、L0-L3 等级
└── index.ts
```

- `PieceSource` 是唯一传输缝；WebRTC 由小世界适配，不进入共享内核。
- 调度器不直接读文件；通过 `PieceSink` 写临时文件并原子提交。
- 测试向量（清单、哈希、令牌、坏源、续传、账本）在 `packages/util/p2p-core/tests/`，当前 14 项通过。
- `piece-server.ts` 尚未单独抽出；HTTP 分片服务先在 `runtime/lib/local-http.js` 的 `handleDrive` 落地，下一步与智慧分析的服务端一起收敛。

### 8.2 智慧分析改造（行为不变）

- `src/bigdata/p2p/downloader.ts`：保留 `Downloader` 作为适配器，内部改调 `PieceScheduler`；`sourcesFor`、`onReceived`、队列语义不变。
- `src/bigdata/p2p/server.ts`：`PeerServer` 改调 `PieceServer`；路由、令牌、限速、`X-Piece-Sha256` 不变。
- `src/bigdata/p2p/token.ts`：保留 `verifyToken` 导出，内部复用 `capability.ts`。
- `src/bigdata/shard-store.ts`：抽出 `PieceStore` 接口，`SqliteShardStore` 实现它；`readPiece` 行为不变。
- `license.ts`：保留 `LicenseGate`，实现共享的 `ContributionGate` 接口；`evaluate()` 字段不变。
- 验收：insight 现有 `check/test/bundle` 全绿，快照无变化。

### 8.3 小世界改造

| 文件 | 改动 |
|---|---|
| `src/index.ts` | 适配器导入 `@deepseek-ai/dsh-p2p-core`，以依赖注入方式传给 `new Runtime(...)`；runtime 保持零运行时依赖 |
| `runtime/lib/files.js` | 增加 `manifestOf(fileId, version)`、`readPiece(fileId, index)`、`verifyPiece()`；保留现有 `importFile/remove/pathFor/descriptor` |
| `runtime/lib/drive.js`（新） | 云盘模型：文件夹、条目、版本、分享、回收站、配额、迁移 |
| `runtime/lib/drive-p2p.js`（新） | 信令会话、WebRTC DataChannel、做种声明、账本、等级闸门、挑战 |
| `runtime/lib/live.js` | 抽出 `SignalMailbox`；直播行为与表结构保持兼容 |
| `runtime/lib/topology.js` | 复用上行/中继容量计算；新增资产 swarm 的来源预算函数 |
| `runtime/lib/local-dht.js` | 新增 `asset` 记录类型；只发布分享描述，不发布正文；沿用配额与签名 |
| `runtime/lib/local-http.js` | 新增云盘所有者路由、分享清单/分片路由、访客下载页；沿用 CSRF/会话与 IPv6 绑定 |
| `runtime/lib/network.js` | 与 insight `ipv6-gate.ts` 对齐公网判定，避免两套规则 |
| `runtime/migrations/016_drive.sql`（新） | `drive_*`、`p2p_*`、`signal_*` 表与索引 |
| `runtime/web/drive.html`、`runtime/web/drive.js`（新） | 访客下载页；支持 WebRTC 优先、HTTP 回退、进度与来源展示 |
| `src/client/index.tsx`、`src/client/locales.ts` | 把「文件与数字资产」改为「数字云盘」；文件夹/列表/分享/下载/贡献中心；中英双语文案 |
| `README.md` | 更新能力边界、加密默认、互惠规则、Known Limitations |

> `runtime/` 是从 `@aiworkin/dsh-plugin-small-world` 随包保留的业务源码，带 `.source-hashes.json` 基线。所有 runtime 改动必须同步上游源码并更新哈希基线；否则升级时会被判定为用户本地修改而不覆盖，造成版本分叉。P0 抽取内核时同时确定「注入」或「带哈希同步副本」的打包方式。

### 8.4 与平台/企业后端的边界

- P1/P2 不新增企业 HTTP 契约；云盘分享、清单、分片、回执都在本机插件内完成。
- P3 若引入平台信用分/中继目录，再按 `docs/dev-kit/rules/contracts.md` 与企业契约流程走：契约真源在 `packages/contracts/src/`，生成物用 `pnpm api:docs && pnpm api:index` 重生成，并跑 `pnpm check:architecture`。
- 平台只做「匿名信用 + 中继目录」，不做正文存储；不改变小世界「本地优先、平台不保存正文」的既有边界。

## 9. 分期实施

### 9.1 当前实施进度（2026-12-04）

| 项 | 状态 | 说明 |
|---|---|---|
| P0 共享内核 | 已完成 | `@deepseek-ai/dsh-p2p-core` 清单/调度/令牌/账本；已注入小世界适配器并随宿主 bundle |
| P1 云盘模型 | 已完成 | 文件夹/条目/版本/分享/回收站/配额；旧 `files` 保留为 blob 层 |
| P1 文件补充信息 | 已完成 | 媒体类型、标题、简介、艺人/作者、专辑、分类、年份、时长、季/集、清晰度、语言、题材、标签；搜索/筛选/分面 |
| P1 面板 | 已完成 | 数字云盘页签、搜索筛选、导入、下载、分享、编辑资料、粘贴分享链接做 P2P 拉取 |
| P1 资产进索引 | 已完成（真源并行工作） | 云盘条目可标记可检索，分享令牌作为检索入口，见 `runtime/lib/drive.js` 的 `assetEntries` 与 `local-index.js` |
| P2 清单 | 已完成 | 导入/新版本自动用共享内核流式生成清单并落 `drive_versions.manifest_json` |
| P2 所有者下载 | 已完成 | 分享页与清单/分片/整文件路由，`downloadShare` 走 `PieceScheduler` |
| P2 跨节点拉取 | 已完成 | `downloadRemote` 以远端清单+内容摘要为准，校验后才落盘 |
| P2 peer 发现与做种 | 已完成（HTTP 通道） | DHT 新增 `asset` 记录：声明“我在该端点持有该摘要的该片”，记录本身即授权凭证（seed grant），服务端只应答自己签发且仍在有效期、且本地仍有公开 P2P 分享的摘要；撤销分享即写墓碑并停止供片；下载完成可自动入库并做种，形成多源 |
| P2 WebRTC DataChannel | 待实施 | 连接层复用直播 `LiveSignaling`/ICE/topology，把 seed grant 作为握手凭据 |
| P3 互惠等级/中继 | 待实施 | `CreditLedger` 已具备；尚未接入来源排序、限速与中继 opt-in |
| P4 硬化 | 待实施 | 加密私有分享、配额 GC、平台信用分、UI 视觉回归 |

验证结果：`node --test` 覆盖云盘模型、清单注入、分享路由、调度器下载、跨节点做种与撤销，以及既有 DHT/索引/HTTP/运行时回归，全部通过；共享内核与客户端 vitest 全绿；小世界 host/client 两面 `tsc -b` 通过；bundle 构建通过。跨节点用例见 `runtime/test/drive-seed.test.mjs`（含伪造 grant 被拒、无 grant 被拒）。

已知约束：主仓库 `runtime/lib/` 被 `.gitignore` 忽略，运行时真源在 `E:\wwwroot\AIworkin\integrations\dsh-plugin-small-world`。本轮发现真源已包含副本缺失的可检索资产改动，改为在真源基线上合并本次 P2P 改动，双向同步后两侧 `node --test` 均通过；依赖共享内核的用例只在主仓库副本运行（真源无 `packages/util/p2p-core` 路径），源码哈希基线已随 `.source-hashes.json` 重录。面板未做浏览器目视回归。

### 9.2 原计划分期

| 阶段 | 交付 | 验收 |
|---|---|---|
| **P0 内核抽取** | `packages/util/p2p-core`；insight 的 downloader/server/token/store 改为适配器；共享测试向量 | insight 现有测试与快照全绿；小世界可注入内核但行为不变 |
| **P1 云盘模型 + 本地分享** | `016_drive.sql`、`drive.js`、清单生成、能力令牌、所有者 HTTP Range、云盘 UI、旧文件迁移 | 本机上传/建文件夹/改版本/分享链接/下载/撤销；旧博客相册不断链；备份恢复通过 |
| **P2 直连 P2P + 做种** | `drive-p2p.js`、`SignalMailbox` 泛化、WebRTC DataChannel、调度器接入、做种声明、L1 账本、DHT `asset` 记录 | 两会话互传；关掉源站仍可从 peer 完成；断点续传；坏源切换；未做种只能走源站且限速 |
| **P3 互惠 + 中继 + 访客页** | 等级/比率/挑战、回执、opt-in 中继、访客下载页、跨 NAT 回退 | 未做种下载慢且来源少；做种后来源/并发提升；挑战失败降级；访客无需登录可下载公开/授权分享 |
| **P4 硬化与收口** | 配额/GC、性能、审计、文档、旧页签下线、回归 | 大文件不阻塞 tick；配额回收不误删声明做种；全量回归与 README/Known Limitations 更新 |

P0 必须先做：否则 P2 会把 insight 的调度/令牌逻辑复制到小世界，后续两端协议漂移。

## 10. 测试与验收

### 10.1 单元

- 清单：签名/验签、篡改拒绝、piece 数/大小/末片、Merkle 根。
- 调度器：多源竞速、逐片校验、坏源拉黑、重试上限、断点续传、临时文件原子提交。
- 令牌：过期、scope、撤销、超次、share/version 绑定。
- 账本：回执计数、自交易排除、比率、升降级、挑战失败降级。
- 加密：密文 piece 哈希、密钥只从 fragment 读取、错误密钥拒绝。

### 10.2 集成（本机双节点/三节点）

- A 分享，B 直连下载；关闭 A 的源站 HTTP，仅 DataChannel 仍可完成。
- 传输中 kill A，B 从 C 续传；piece bitmap 不丢。
- B 未做种：来源只有源站/中继，并发受限；B 做种后同一文件来源数/并发提升。
- 公开分享页无需登录可下载；私有分享无令牌/过期/撤销均拒绝。
- 路径穿越、超大 piece、重复 nonce、自报哈希全部拒绝。
- 博客/相册/直播/聊天回归；备份恢复后云盘条目、版本、分享、账本一致。

### 10.3 命令

- 共享包与 insight：`pnpm --filter @aipdd/dsh-awbotdsh-insight check | test | bundle`。
- 小世界：`pnpm --filter @aipdd/dsh-awbotdsh-small-world check | test | bundle`；runtime 测试沿用 `node --test test/*.test.mjs`。
- GUI/可见输出：`pnpm run test:gui`；面板可见变化补 `DSH_SNAPSHOT=replay pnpm run test:web`。
- 若 P3 改了企业契约：`pnpm api:docs && pnpm api:index && pnpm check:architecture`。

## 11. 风险与取舍

| 风险 | 应对 |
|---|---|
| NAT/防火墙导致直连失败 | HTTP IPv6 回退；`awbot-remote`/平台中继；WebRTC ICE 超时后快速降级，不让用户长时间等待 |
| 冷启动与白嫖 | L1 试用额度 + optimistic unchoke + 比率门槛；额度用完回 L0，但保留「开放即恢复」 |
| 账本被改客户端伪造 | v1 用对等 tit-for-tat + 回执；P3 可选平台信用分；不把本机账本当全网真相 |
| 小世界 runtime 零依赖与新共享包冲突 | 适配器注入内核；若打包链不允许 runtime 外部依赖，则把共享包构建产物以哈希清单方式同步进 `runtime/lib/p2p-core/`，仍由共享测试向量约束 |
| 直播信令泛化影响现有直播 | 先加 `signal_*` 新表并双写/兼容，直播回归通过后再收口；不在同一提交删除 `live_signals` |
| 大文件哈希/传输阻塞主线程 | 流式哈希、分片异步、传输与 tick 解耦；必要时用 worker；不让同步 IO 进入每分钟 tick |
| 磁盘增长 | 配额 + LRU + 声明做种不静默回收；面板可见占用与回收建议 |
| 私有分享经公共 HTTP 泄露 | 私有分享默认 AES-GCM；公开分享明确提示「公开可访问」；访客页不列目录 |
| 与旧「文件与数字资产」断链 | `files` 保留为 blob 层；迁移只加条目不改 blob；`content_assets` 不动 |

## 12. 待确认决策

1. **互惠是「降速」还是「硬拒」**：建议默认降速（符合「才足够快」），分享者可对单个分享开启「必须做种才可下载」的硬门槛。
2. **私有分享加密默认值**：建议私有默认加密、公开默认不加密；两者都允许分享者改。
3. **共享内核形态**：建议抽 `packages/util/p2p-core` 并由适配器注入；若小世界打包链限制，退化为带哈希校验的同步副本。
4. **新用户试用额度**：建议按「下载字节数」而非时间，避免用户离线期间额度被消耗；具体数值进配置，不写死。
5. **平台信用分**：建议 v1 不做，P3 再评估；先验证本地 tit-for-tat 是否足够。
6. **中继来源**：优先复用已部署的 `awbot-remote`；没有部署时只用直连 + 源站，不强行造中继。

---

附：相关事实源

- 智慧分析 P2P 实施方案：`docs/分布式P2P数据网络-智慧分析插件实施方案.md`
- 智慧分析 P2P 代码：`awbotdsh-client/packages/client/awbotdsh-insight/src/bigdata/`
- 小世界运行时：`awbotdsh-client/packages/client/awbotdsh-small-world/runtime/`
- 小世界适配与凭据：`awbotdsh-client/packages/client/awbotdsh-small-world/src/`
- 跨端中继/ICE：`services/awbot-remote/src/`
- 企业契约规则：`docs/dev-kit/rules/contracts.md`（仅 P3 触及时）

# AIPDD Remote fork 维护说明

## 状态

- 本目录是 `liguobao/ds-harness-remote`（MIT）的项目自持 fork，基线版本 `0.6.9`。
- **不跟随上游**：不拉取、不合并、不比对上游的 commit、tag 或发布物。
- 行为与协议以本仓库为准：`docs/`、`packages/protocol`、`fixtures/` 是事实源；上游文档只作历史参考。
- 本目录下的 `.github/workflows/*` 属于上游仓库，在本仓不会触发，保留仅为对照；新增发布流程不要接它们。

## 改动路径

1. 直接修改本目录中的 `packages/plugin` 或协议/共享包。
2. 构建 `packages/plugin`（`pnpm --filter ds-harness-remote build`）。
3. 在 `awbotdsh-client/` 运行 `pnpm sync:remote` 刷新品牌包装包的 `dist/`。
4. 运行 DSH 客户端检查与打包校验。

不再维护 `UPSTREAM.md` 里的“改上游再刷新”流程；该文件已改为指向本目录。

## 许可证与署名

- 保留 `LICENSE`、`packages/plugin/LICENSE` 与所有上游版权头；随包分发的产物必须保留 MIT 声明。
- 根仓 `docs/dev-kit/THIRD_PARTY.md` 登记本 fork 的来源与改动态。

## 安全责任

- fork 后上游的安全修复不会自动进入本仓；需要人工关注上游安全公告并按本仓协议评估后手工移植。
- 协议、加密、鉴权、白名单等 fail-closed 规则不得因“简化”而放宽；变更必须同步测试与 `fixtures/`。

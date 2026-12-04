# AWBotDSH 面板宿主共享件（@aipdd/dsh-awbotdsh-host-kit）

非插件包：没有 `dsh.id`、没有 cordis 入口，只被 AWBotDSH 面板插件的 Host 半边引用。

## Summary

集中 AWBotDSH 面板插件（音视频、营销工具、智慧分析、供需服务）在 `src/routes.ts` 里重复实现的宿主件：

- `createPanelHost({ packageRoot, staticFiles, csp })`：所有者校验（`isOwner`）、JSON/文件响应头（`no-store` + `nosniff`，可选 `content-disposition`）、面板 HTML 的 `no-store`/`referrer-policy`/CSP 头，以及按白名单读取 `panel/*` 与包根 `icon.svg`。
- `readJsonBody(req, maxBytes, reject?)`：带字节上限的请求体读取与 JSON 解析；缺省错误文案按上限给出「请求内容超过 NMB」，插件可换成自己的错误类型。

CSP、白名单和 403 文案仍由各插件持有：可嵌入的外链资源和界面文案不同，收进包里反而会把差异藏起来。

## 打包

包只发布 `lib`，并被消费者以开发依赖引入：AWBotDSH 插件的 Node 半边在 `tsdown` 打包时把它内联进 `lib/index.js`，运行时不需要额外安装本包。测试通过根 `tsconfig.base.json` 的 `paths` 直接读源码。

# AWBotDSH 浏览器桥接（Chrome / Edge 插件）

让 AWBotDSH 客户端里的 Agent 能操作**你正在用的这个浏览器**：列标签页、打开网址、读页面正文、点击元素、填写输入框、读取交互快照、截图。

它是 RPA 的统一工具面在本机 Chrome 上的执行端。客户端优先使用内置指纹 Chromium；没有内置窗口或用户明确要求接管日常 Chrome 时，才走这条桥。

## 安装

1. Chrome / Edge 地址栏打开 `chrome://extensions/`（Edge 为 `edge://extensions/`），右上角开启「开发者模式」。
2. 点「加载已解压的扩展程序」，选中本文件夹（`chrome-bridge-extension`）。
3. 点工具栏上的插件图标，填入：
   - **桥接地址**：默认 `http://127.0.0.1:35911`（与客户端「插件」页显示的一致）；
   - **桥接令牌**：在客户端「插件 → Chrome 插件桥接」点「复制桥接信息」取得。
4. 点「保存并连接」，状态显示「已连接」即接通。

## 能做什么 / 不做什么

| 能力 | 说明 |
| --- | --- |
| `chrome_tabs` / `awbotdsh_rpa_windows` | 列出所有标签页（标题、地址、是否当前激活） |
| `chrome_open` | 新标签打开一个 http(s) 地址 |
| `chrome_read` / `awbotdsh_rpa_observe` | 读取当前标签页正文，或返回带稳定 CSS selector 的交互快照 |
| `chrome_click` / `awbotdsh_rpa_act` | 按 CSS selector 点击元素 |
| `chrome_fill` / `awbotdsh_rpa_act` | 按 CSS selector 填值并触发 input/change |
| `page.step` | press / scroll / wait / select / check / submit / focus / snapshot |
| `page.screenshot` | 截取标签页当前可见视口，返回 PNG data URL 给客户端落盘 |
| `awbotdsh_rpa_screenshot` | 客户端保存完整截图并返回本地路径与尺寸 |

- 桥接只监听 `127.0.0.1`，不接受外部网络连接；
- 不读 Cookie、不修改请求头、不绕过验证码；
- 页面内容只回传给本机客户端里的模型，不上传平台；
- 不执行任意脚本，不提供 `chrome.debugger` / `eval`；Canvas、WebGL 或图片化页面由桌面视觉 CU 兜底。

## 安全提示

桥接令牌等价于「允许本机客户端操作这个浏览器」，不要发到群里或写进公开文档；怀疑泄露时在客户端「插件」页重启桥接重新生成令牌，并在插件弹窗里更新。
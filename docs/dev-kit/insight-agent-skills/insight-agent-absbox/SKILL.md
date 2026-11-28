---
name: insight-agent-absbox
description: 在用户 Python 环境运行 AbsBox 全量多资产现金流、瀑布与定价；引擎许可由用户承担。
---

# AbsBox 结构化融资作业

## 边界

只做假设推演，不构成评级、投资建议或发行文件。AbsBox 后端引擎的许可与部署由用户自行确认。

## 输入

`input.json` 必须包含 `pool,structure,assumptions`；支持多资产、循环与复杂触发，具体以用户安装版本为准。

## 执行

运行 `python scripts/run.py --input input.json --output-dir .`。缺依赖或引擎许可不可用时写 `missing_dependency` 或 `license_required`，不伪造现金流。

## 输出

`result.json` 必须包含 `cashflows,tranches,scenarios`，并写 `run.log,usage.json`。每期现金流需满足守恒，结果导入平台留存版本。

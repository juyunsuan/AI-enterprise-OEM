---
name: insight-agent-scorecard
description: 在用户 Python 环境运行 scorecardpy 或 toad 全量评分卡流程；平台内保留可复核的 TS 子集。
---

# 评分卡全量作业

## 边界

只做内部风控参考，不输出通过或拒绝结论。样本与标签由用户保证合法合规。

## 输入

`input.json` 必须包含 `samples,features,label`；可选 `bins,split,selection`。

## 执行

运行 `python scripts/run.py --input input.json --output-dir .`。缺依赖时写 `missing_dependency`；优先 scorecardpy，缺失时可回退 toad，但必须在日志记录实际使用库。

## 输出

`result.json` 必须包含 `bins,coefficients,metrics,scorecard`，并写 `run.log,usage.json`。指标至少含 IV、KS、AUC、PSI。

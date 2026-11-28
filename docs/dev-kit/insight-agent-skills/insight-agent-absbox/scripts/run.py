#!/usr/bin/env python3
"""Run an insight Agent skill package and emit the platform result contract."""
from __future__ import annotations

import argparse
import importlib
import importlib.util
import json
import platform
import sys
import time
import traceback
from pathlib import Path
from typing import Any

SKILL = Path(__file__).resolve().parent.parent.name
REQUIRED_OUTPUTS: dict[str, list[str]] = {
    "insight-agent-qlib": ["metrics", "equityCurve", "trades"],
    "insight-agent-riskfolio": ["metrics", "weights", "equityCurve"],
    "insight-agent-scorecard": ["metrics", "scorecard", "scoredRows"],
    "insight-agent-absbox": ["metrics", "tranches", "cashflows"],
    "insight-agent-lgd": ["metrics", "predictions"],
    "insight-agent-openbb": ["metrics", "data"],
}
REQUIRED_INPUTS: dict[str, list[str]] = {
    "insight-agent-qlib": ["quotes", "config"],
    "insight-agent-riskfolio": ["quotes", "config"],
    "insight-agent-scorecard": ["rows", "config"],
    "insight-agent-absbox": ["pool", "deal", "config"],
    "insight-agent-lgd": ["rows", "config"],
    "insight-agent-openbb": ["query", "config"],
}


def write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, default=str) + "\n", encoding="utf-8")


def empty_result(status: str, message: str, **extra: Any) -> dict[str, Any]:
    result: dict[str, Any] = {"status": status, "message": message, **extra}
    for key in REQUIRED_OUTPUTS.get(SKILL, []):
        result.setdefault(key, [] if key != "metrics" else {})
    return result


def missing_dependency(name: str, exc: BaseException | None = None) -> dict[str, Any]:
    detail = f"；{exc}" if exc else ""
    return empty_result(
        "missing_dependency",
        f"当前环境缺少 {name}，请先安装 requirements.txt 后重试{detail}",
        dependency=name,
        python=platform.python_version(),
    )


def riskfolio_run(data: dict[str, Any]) -> dict[str, Any]:
    import numpy as np
    import pandas as pd
    import riskfolio as rp

    quotes = data.get("quotes") or []
    config = data.get("config") or {}
    if not quotes:
        return empty_result("invalid_input", "quotes 不能为空")
    frame = pd.DataFrame(quotes)
    date_col = next((key for key in ("date", "tradeDate", "timestamp") if key in frame), None)
    value_col = next((key for key in ("adjClose", "close", "price", "value") if key in frame), None)
    if not date_col or not value_col:
        return empty_result("invalid_input", "quotes 需要 date 与 close/adjClose 字段")
    series = frame[[date_col, value_col]].copy()
    series[date_col] = pd.to_datetime(series[date_col])
    series = series.set_index(date_col)[value_col].astype(float).sort_index()
    returns = series.pct_change().dropna().to_frame("asset")
    if returns.empty:
        return empty_result("invalid_input", "可用收益样本不足")
    portfolio = rp.Portfolio(returns=returns)
    method = str(config.get("method") or "HRP")
    weights = portfolio.rp_optim(method=method, rm=config.get("riskMeasure", "MV"), model="Classic")
    if isinstance(weights, pd.Series):
        weights = weights.to_frame("weight")
    rows = []
    for asset, row in weights.iterrows():
        rows.append({"asset": str(asset), "weight": float(row.iloc[0])})
    equity = (1 + returns.mul(weights.iloc[:, 0], axis=0)).cumprod()
    return {
        "status": "success",
        "metrics": {
            "annualReturn": float(returns.mul(weights.iloc[:, 0], axis=0).mean() * 252),
            "annualVolatility": float(returns.mul(weights.iloc[:, 0], axis=0).std() * np.sqrt(252)),
            "observations": int(len(returns)),
        },
        "weights": rows,
        "equityCurve": [{"date": str(index.date()), "value": float(value)} for index, value in equity.items()],
        "trades": [],
        "library": getattr(rp, "__version__", "unknown"),
    }


def openbb_run(data: dict[str, Any]) -> dict[str, Any]:
    from openbb import obb

    query = data.get("query") or {}
    config = data.get("config") or {}
    symbol = str(query.get("symbol") or "").strip()
    if not symbol:
        return empty_result("invalid_input", "query.symbol 不能为空")
    start = query.get("startDate")
    end = query.get("endDate")
    kwargs: dict[str, Any] = {"provider": config.get("provider") or "yfinance"}
    if start:
        kwargs["start_date"] = start
    if end:
        kwargs["end_date"] = end
    frame = obb.equity.price.historical(symbol=symbol, **kwargs).to_df()
    if frame.empty:
        return empty_result("no_data", f"{symbol} 没有返回行情")
    frame = frame.reset_index()
    records = json.loads(frame.to_json(orient="records", date_format="iso"))
    return {
        "status": "success",
        "metrics": {"symbol": symbol, "rows": len(records)},
        "data": records,
        "provider": kwargs["provider"],
    }


def scorecard_run(data: dict[str, Any]) -> dict[str, Any]:
    import numpy as np
    import pandas as pd
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import roc_auc_score
    from sklearn.model_selection import train_test_split

    rows = data.get("rows") or []
    config = data.get("config") or {}
    if len(rows) < 20:
        return empty_result("invalid_input", "评分卡至少需要 20 行样本")
    frame = pd.DataFrame(rows)
    target = str(config.get("target") or "default")
    features = [str(item) for item in (config.get("features") or [])]
    if target not in frame or not features:
        return empty_result("invalid_input", "需要 config.target 与 config.features")
    clean = frame[[target, *features]].dropna()
    y = clean[target].astype(int)
    if y.nunique() != 2:
        return empty_result("invalid_input", "目标变量必须同时包含 0 和 1")
    x = clean[features].apply(pd.to_numeric, errors="coerce").fillna(0)
    x_train, x_test, y_train, y_test = train_test_split(x, y, test_size=0.25, random_state=42, stratify=y)
    model = LogisticRegression(max_iter=2000, solver="liblinear")
    model.fit(x_train, y_train)
    probabilities = model.predict_proba(x_test)[:, 1]
    pdo = float(config.get("pdo") or 20)
    base_score = float(config.get("baseScore") or 600)
    factor = pdo / np.log(2)
    offset = base_score - factor * np.log(1 / 0.05)
    score = np.round(offset - factor * np.log(np.clip(probabilities, 1e-8, 1 - 1e-8) / np.clip(1 - probabilities, 1e-8, 1)), 2)
    coefficients = [{"feature": name, "coefficient": float(value)} for name, value in zip(features, model.coef_[0])]
    return {
        "status": "success",
        "metrics": {"auc": float(roc_auc_score(y_test, probabilities)), "rows": int(len(clean)), "testRows": int(len(x_test))},
        "scorecard": {"pdo": pdo, "baseScore": base_score, "offset": float(offset), "coefficients": coefficients},
        "scoredRows": [{"score": float(value), "probabilityDefault": float(prob)} for value, prob in zip(score, probabilities)],
        "trainedAt": int(time.time()),
    }


def lgd_run(data: dict[str, Any]) -> dict[str, Any]:
    import numpy as np
    import pandas as pd
    from sklearn.linear_model import LinearRegression
    from sklearn.metrics import mean_absolute_error, r2_score
    from sklearn.model_selection import train_test_split

    rows = data.get("rows") or []
    config = data.get("config") or {}
    if len(rows) < 10:
        return empty_result("invalid_input", "LGD 至少需要 10 行样本")
    frame = pd.DataFrame(rows)
    target = str(config.get("target") or "lgd")
    features = [str(item) for item in (config.get("features") or [])]
    if target not in frame or not features:
        return empty_result("invalid_input", "需要 config.target 与 config.features")
    clean = frame[[target, *features]].dropna()
    y = pd.to_numeric(clean[target], errors="coerce").clip(0, 1)
    x = clean[features].apply(pd.to_numeric, errors="coerce").fillna(0)
    x_train, x_test, y_train, y_test = train_test_split(x, y, test_size=0.25, random_state=42)
    model = LinearRegression().fit(x_train, y_train)
    predicted = np.clip(model.predict(x_test), 0, 1)
    return {
        "status": "success",
        "metrics": {
            "mae": float(mean_absolute_error(y_test, predicted)),
            "r2": float(r2_score(y_test, predicted)),
            "rows": int(len(clean)),
            "testRows": int(len(x_test)),
        },
        "predictions": [{"lgd": float(value)} for value in predicted],
        "coefficients": [{"feature": name, "coefficient": float(value)} for name, value in zip(features, model.coef_)],
    }


def configured_adapter_run(data: dict[str, Any]) -> dict[str, Any]:
    adapter = (data.get("config") or {}).get("adapter") or {}
    module_name = str(adapter.get("module") or "").strip()
    function_name = str(adapter.get("function") or "run").strip()
    if not module_name:
        return empty_result(
            "missing_configuration",
            "该重能力需要 config.adapter.module 指向用户环境中的执行适配器；平台不会内置或伪造模型结果",
        )
    module = importlib.import_module(module_name)
    function = getattr(module, function_name)
    result = function(data)
    if not isinstance(result, dict):
        return empty_result("invalid_output", "适配器必须返回 JSON 对象")
    return result


def execute(data: dict[str, Any]) -> dict[str, Any]:
    if SKILL == "insight-agent-riskfolio":
        return riskfolio_run(data)
    if SKILL == "insight-agent-openbb":
        return openbb_run(data)
    if SKILL == "insight-agent-scorecard":
        return scorecard_run(data)
    if SKILL == "insight-agent-lgd":
        return lgd_run(data)
    return configured_adapter_run(data)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output-dir", required=True)
    args = parser.parse_args()
    started = time.time()
    output_dir = Path(args.output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    log_path = output_dir / "run.log"
    usage_path = output_dir / "usage.json"
    result_path = output_dir / "result.json"
    logs: list[str] = []
    usage = {"skill": SKILL, "call": 0, "tokenIn": 0, "tokenOut": 0, "elapsedMs": 0}
    exit_code = 0
    try:
        data = json.loads(Path(args.input).read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError("input.json 顶层必须是对象")
        missing = [key for key in REQUIRED_INPUTS.get(SKILL, []) if key not in data]
        if missing:
            result = empty_result("invalid_input", f"缺少必填输入：{', '.join(missing)}", missingFields=missing)
        else:
            requirements = (output_dir.parent / "requirements.txt")
            if requirements.exists():
                for line in requirements.read_text(encoding="utf-8").splitlines():
                    package = line.strip().split("==")[0].split(">=")[0].split("<=")[0].strip()
                    if not package or package.startswith("#"):
                        continue
                    module_name = {"scikit-learn": "sklearn", "pyqlib": "qlib"}.get(package, package.replace("-", "_"))
                    if importlib.util.find_spec(module_name) is None:
                        result = missing_dependency(package)
                        break
                else:
                    result = execute(data)
            else:
                result = execute(data)
        status = str(result.get("status") or "success")
        if status != "success":
            exit_code = 2
        logs.append(f"skill={SKILL} status={status}")
        write_json(result_path, result)
    except Exception as exc:  # noqa: BLE001 - Agent packages must return a structured failure.
        exit_code = 3
        result = empty_result("execution_error", str(exc), traceback=traceback.format_exc(limit=8))
        logs.append(f"skill={SKILL} status=execution_error error={exc}")
        write_json(result_path, result)
    usage["elapsedMs"] = int((time.time() - started) * 1000)
    usage["call"] = 1
    write_json(usage_path, usage)
    log_path.write_text("\n".join(logs) + "\n", encoding="utf-8")
    print(json.dumps({"status": result.get("status"), "outputDir": str(output_dir)}, ensure_ascii=False))
    return exit_code


if __name__ == "__main__":
    sys.exit(main())

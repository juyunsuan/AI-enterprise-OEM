/** 打包智慧分析 Agent 技能包到 frontend/public/downloads。 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { collectFiles, listZipEntries, writeStoreZip } from "./lib/zip-store.mjs";

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(path.join(root, "package.json"));
const contracts = require(path.join(root, "packages/contracts/dist/index.js"));
const sourceRoot = path.join(root, "docs", "dev-kit", "insight-agent-skills");
const outDir = path.join(root, "frontend", "public", "downloads");
let failed = false;

mkdirSync(outDir, { recursive: true });
for (const skill of contracts.INSIGHT_AGENT_SKILLS) {
  const source = path.join(sourceRoot, skill.slug);
  const files = collectFiles(source, "");
  const names = files.map((file) => file.name);
  if (!names.includes("SKILL.md") || !names.includes("scripts/run.py")) {
    console.error(`${skill.slug}: 缺少 SKILL.md 或 scripts/run.py`);
    failed = true;
    continue;
  }
  const output = path.join(outDir, skill.zipFile);
  const { count, backslash } = writeStoreZip(output, files);
  const entries = listZipEntries(output);
  console.log(`已打包 ${skill.slug} v${skill.version} → frontend/public/downloads/${skill.zipFile}（${count} 个条目，反斜杠 ${backslash}）`);
  if (backslash) failed = true;
}
if (failed) process.exit(1);

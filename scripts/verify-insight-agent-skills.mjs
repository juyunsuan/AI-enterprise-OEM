/** 校验智慧分析 Agent 技能包真源与下载 zip 的一致性。 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { collectFiles, listZipEntries } from "./lib/zip-store.mjs";

const root = path.resolve(import.meta.dirname, "..");
const require = createRequire(path.join(root, "package.json"));
const contracts = require(path.join(root, "packages/contracts/dist/index.js"));
const sourceRoot = path.join(root, "docs", "dev-kit", "insight-agent-skills");
const downloads = path.join(root, "frontend", "public", "downloads");
const errors = [];
const fail = (message) => errors.push(message);

for (const skill of contracts.INSIGHT_AGENT_SKILLS) {
  const source = path.join(sourceRoot, skill.slug);
  if (!existsSync(source)) {
    fail(`缺少技能真源 ${skill.slug}`);
    continue;
  }
  const files = collectFiles(source, "");
  const names = files.map((file) => file.name);
  for (const required of ["SKILL.md", "requirements.txt", "scripts/run.py", "schemas/input.schema.json", "schemas/output.schema.json"]) {
    if (!names.includes(required)) fail(`${skill.slug}: 缺少 ${required}`);
  }
  const markdown = readFileSync(path.join(source, "SKILL.md"), "utf8");
  if (!markdown.includes(`name: ${skill.slug}`)) fail(`${skill.slug}: SKILL.md name 与契约不一致`);
  if (!markdown.includes("result.json") || !markdown.includes("usage.json")) fail(`${skill.slug}: SKILL.md 未说明结果与用量文件`);
  for (const schema of names.filter((name) => name.endsWith(".schema.json"))) {
    try {
      JSON.parse(readFileSync(path.join(source, schema), "utf8"));
    } catch {
      fail(`${skill.slug}: ${schema} 不是合法 JSON`);
    }
  }
  const zip = path.join(downloads, skill.zipFile);
  if (!existsSync(zip)) {
    fail(`${skill.slug}: 缺少下载包 ${skill.zipFile}`);
    continue;
  }
  const entries = listZipEntries(zip);
  if (entries.some((entry) => entry.includes("\\"))) fail(`${skill.slug}: zip 含反斜杠条目`);
  if (entries.length !== names.length || names.some((name) => !entries.includes(name))) {
    fail(`${skill.slug}: zip 条目与真源不一致`);
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
} else {
  console.log(`智慧分析 Agent 技能一致（${contracts.INSIGHT_AGENT_SKILLS.length} 个包）`);
}

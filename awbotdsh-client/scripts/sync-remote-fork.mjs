/**
 * Refresh the branded Remote plugin's dist from the project-owned fork build.
 *
 * Source of truth: services/ds-harness-remote/packages/plugin (built by
 * `pnpm --filter ds-harness-remote build` inside that workspace).
 * The wrapper's dist/ is intentionally gitignored, so packaging must run this
 * after rebuilding the fork.
 *
 * Branding is part of the copy: the fork exports the upstream name/module id,
 * while the DSH loader expects the AIPDD package id.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const brand = "@aipdd/aipdd-ds-harness-remote";
const root = resolve(import.meta.dirname, "..", "..");
const forkPlugin = join(root, "services", "ds-harness-remote", "packages", "plugin");
const source = join(forkPlugin, "dist");
const wrapper = join(
  root,
  "awbotdsh-client",
  "packages",
  "client",
  "aipdd-ds-harness-remote",
);
const target = join(wrapper, "dist");

/**
 * Mirror the fork's locale resources into the wrapper package.
 *
 * The wrapper's `locale/` used to be copied by hand, and only the JSON files made it:
 * each JSON declares `meta.detail`, so the shipped package pointed at Markdown files it
 * did not contain, and the plugin market answered "详细介绍文件无效". Copying the whole
 * directory and then asserting every declared detail exists keeps the two trees honest.
 */
function mirrorLocale() {
  const from = join(forkPlugin, "locale");
  if (!existsSync(from)) throw new Error(`Missing fork locale directory: ${from}`);
  cpSync(from, join(wrapper, "locale"), { recursive: true, force: true });
  const names = readdirSync(from);
  for (const name of names.filter((entry) => entry.endsWith(".json"))) {
    const meta = JSON.parse(readFileSync(join(from, name), "utf8"))?.meta;
    const detail = meta && typeof meta.detail === "string" ? meta.detail : undefined;
    if (detail === undefined) continue;
    if (!names.includes(detail.replace(/^locale\//, ""))) {
      throw new Error(
        `Fork locale resource is inconsistent: ${name} declares meta.detail "${detail}" but ${from} has no such file.`,
      );
    }
  }
  console.log(`synced locale (${names.length} resources) -> ${join(wrapper, "locale")}`);
}

function built(file) {
  const path = join(source, file);
  if (!existsSync(path) || statSync(path).size === 0) {
    throw new Error(
      `Missing fork build output: ${path}. Run "pnpm --filter ds-harness-remote build" in services/ds-harness-remote first.`,
    );
  }
  return path;
}

function branded(file, replacements) {
  let text = readFileSync(built(file), "utf8");
  for (const [from, to] of replacements) {
    if (!text.includes(from)) {
      throw new Error(`Fork build no longer contains the branding marker: ${from} (${file})`);
    }
    text = text.split(from).join(to);
  }
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, file), text);
  console.log(`synced ${file} -> ${join(target, file)}`);
}

branded("index.js", [['var name = "ds-harness-remote";', `var name = "${brand}";`]]);
branded("client.js", [
  ['var clientModuleId = "ds-harness-remote"', `var clientModuleId = "${brand}"`],
]);
mirrorLocale();

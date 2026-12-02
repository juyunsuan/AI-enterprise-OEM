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
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const brand = "@aipdd/aipdd-ds-harness-remote";
const root = resolve(import.meta.dirname, "..", "..");
const source = join(root, "services", "ds-harness-remote", "packages", "plugin", "dist");
const target = join(
  root,
  "awbotdsh-client",
  "packages",
  "client",
  "aipdd-ds-harness-remote",
  "dist",
);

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

import { copyFile, mkdir } from 'node:fs/promises'
import { build } from 'esbuild'

const out = 'lib/knowledge'
await mkdir(out, { recursive: true })
await build({
  entryPoints: ['src/knowledge/panel/panel.ts'],
  outfile: `${out}/panel.js`,
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  sourcemap: true,
})
for (const file of ['panel.html', 'style.css']) {
  await copyFile(`src/knowledge/panel/${file}`, `${out}/${file}`)
}
for (const file of ['center.html', 'center-page.css', 'center-page.js']) {
  await copyFile(`src/knowledge/${file}`, `${out}/${file}`)
}
for (const file of ['security-worker.py', 'security-extra-worker.py']) {
  await copyFile(`src/knowledge/${file}`, `${out}/${file}`)
}
await copyFile('node_modules/sql.js/dist/sql-wasm.wasm', `${out}/sql-wasm.wasm`)
console.log('knowledge panel built:', out)

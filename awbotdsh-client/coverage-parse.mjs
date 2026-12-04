import fs from 'node:fs'
const cov = JSON.parse(fs.readFileSync('coverage/coverage-final.json', 'utf8'))
const targets = ['service.ts', 'engine.ts', 'ingest.ts', 'license.ts', 'settings.ts', 'shard-store.ts', 'state-db.ts', 'sync.ts', 'registry.ts']
for (const f of Object.keys(cov)) {
  const norm = f.replace(/\\/g, '/')
  const base = norm.split('/').pop()
  if (!norm.includes('src/bigdata/') || !targets.includes(base)) continue
  const c = cov[f]
  const src = fs.readFileSync(f, 'utf8').split(/\r?\n/)
  console.log('=== ' + base)
  for (const [k, counts] of Object.entries(c.b)) {
    const bm = c.branchMap[k]
    counts.forEach((v, i) => {
      if (v === 0) {
        const loc = bm.locations && bm.locations[i] && bm.locations[i].start ? bm.locations[i].start.line : bm.line
        const srcLine = src[loc - 1] ? `${loc}: ${src[loc - 1].trim()}` : String(loc)
        console.log(`  B ${bm.type}#${i} @${srcLine}`)
      }
    })
  }
}

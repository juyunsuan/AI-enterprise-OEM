import fs from 'node:fs'
const cov = JSON.parse(fs.readFileSync('coverage/coverage-final.json', 'utf8'))
const targets = ['service.ts', 'engine.ts', 'ingest.ts', 'license.ts', 'settings.ts', 'shard-store.ts', 'state-db.ts', 'sync.ts', 'registry.ts']
for (const f of Object.keys(cov)) {
  const norm = f.replace(/\\/g, '/')
  const base = norm.split('/').pop()
  if (!norm.includes('src/bigdata/') || !targets.includes(base)) continue
  const c = cov[f]
  for (const [k, counts] of Object.entries(c.b)) {
    const bm = c.branchMap[k]
    counts.forEach((v, i) => {
      if (v === 0 && bm.type === 'if') console.log(`${base} if#${i} branchMap=`, JSON.stringify(bm))
    })
  }
}

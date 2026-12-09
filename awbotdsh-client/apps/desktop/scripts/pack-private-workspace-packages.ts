/** Stage private workspace packages that packed dsh family members require at runtime. */

import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pnpmInvocation } from '../../../scripts/pnpm-invocation.ts'
import { runConcurrent } from '../../../scripts/release/process.ts'
import { selectPrivateWorkspaceClosure, workspaceRoot } from './private-workspace-closure.ts'

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { out: { type: 'string' } },
    allowPositionals: false,
  })
  if (values.out === undefined) throw new Error('desktop private pack: --out must name the package staging directory')
  const root = workspaceRoot()
  const destination = resolve(root, values.out)
  const closure = selectPrivateWorkspaceClosure(root)
  for (const entry of closure) {
    const invocation = pnpmInvocation(['--dir', entry.directory, 'pack', '--pack-destination', destination])
    await runConcurrent(invocation.command, invocation.args, { cwd: root })
    console.log(`desktop private pack: ${entry.name}`)
  }
  console.log(`desktop private pack: ${String(closure.length)} tarball(s) in ${values.out}`)
}

await main()

# Fork source of truth

This package is built from the project-owned fork at:

`services/ds-harness-remote`

That tree is the editable source and the only source of truth for Remote behavior.
It does not track upstream: do not fetch, merge, or compare against
`liguobao/ds-harness-remote`. See `services/ds-harness-remote/FORK.md`.

The AIPDD wrapper remains the default plugin entry registered in
`packages/boot/app-boot/src/profile.ts` and `packages/bundle/web-app/package.json`.
Change Remote behavior in the fork, rebuild
`services/ds-harness-remote/packages/plugin`, then run `pnpm sync:remote`
from `awbotdsh-client/` (or `node scripts/sync-remote-fork.mjs`) to refresh
this package's `dist/`, and run the client checks.

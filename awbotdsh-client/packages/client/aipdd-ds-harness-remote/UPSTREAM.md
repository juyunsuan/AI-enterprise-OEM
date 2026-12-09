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

## Mirrored source

`pnpm sync:remote` also mirrors the fork's TypeScript source into this repository, byte for
byte: this package's `src/` plus the four sibling libraries under `packages/remote/`
(`@dsh-remote/protocol`, `client-core`, `webrtc`, `crypto`). The mirror is what
`verify-client-packages` reads to resolve this dynamic Web row's package-asset references,
so it must stay present and must not be edited here — every change belongs in the fork.

Two consequences are recorded deliberately:

- The mirrored tsconfigs keep the fork's compiler shape (`strict` without
  `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `noUnusedLocals`/`noUnusedParameters`,
  with `moduleDetection: "legacy"`). Applying our stricter flags here would rewrite vendored
  source that the next sync restores, so the parity lives in the config, not in the files.
- `.oxlintrc.json` and `.oxlintrc.staged.json` ignore `packages/remote/**/src/**` and this
  package's `src/**`, for the same reason the repository already ignores `vendor/**`: vendored
  source keeps its own style, and the fork's workspace gates it.

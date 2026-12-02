# AIPDD fork of ds-harness-remote

This directory is the project-owned fork of [liguobao/ds-harness-remote](https://github.com/liguobao/ds-harness-remote), MIT licensed. Fork baseline: `0.6.9`.

The fork is self-maintained. We do not fetch, merge, or compare against upstream commits, tags, or release artifacts. All Remote Host/Client changes for AWBotDSH are made in this tree and surfaced through the branded wrapper `awbotdsh-client/packages/client/aipdd-ds-harness-remote`.

It is kept outside the `awbotdsh-client` pnpm workspace so its standalone workspace, patches and native WebRTC dependencies do not alter the DSH dependency graph.

AWBotDSH ships the branded wrapper as a default plugin. The wrapper's `dist/` is produced from this source after applying the AIPDD package identity and default-plugin integration. To change Remote behavior, edit this source tree, build `packages/plugin`, then refresh the wrapper package and rerun the DSH client checks.

Upstream workflows under this directory's `.github/` belong to the upstream repository and are inactive here. See [FORK.md](FORK.md) for the maintenance policy.

Licensing and attribution remain in `LICENSE`, `packages/plugin/LICENSE`, and the upstream notices in this directory. MIT notices must be preserved in every redistributed artifact.

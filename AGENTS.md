# AGENTS.md — `vulpi-apps/action`

Guidelines for contributors and coding agents working on `vulpi-apps/action`.

## Scope & Architecture

- Pure Node.js (`>=20`, zero external npm dependencies) composite GitHub Action
  wrapping the canonical native `vulpi` CLI from `vulpi-apps/vulpi`.
- Never reimplement Vulpi runtime, bundling, or CLI business logic in JS/TS.
- Always verify downloaded `vulpi` release archives via SHA-256 and validate
  archive entry paths against path traversal before extraction.
- Keep `src/manifest.mjs` 100% aligned with ADR-0008 (`vulpi/updater/updater.v`)
  canonical payloads (`vulpi-update-manifest-v1\nversion=...\nsha256=...\nchannel=...\n`)
  and Ed25519 `key_id` derivation.

## Workflow & Standards

- Never push directly to `main`; use topic branches and Pull Requests.
- Pin all GitHub Actions in `action.yml` and `.github/workflows/*.yml` to exact
  40-character commit SHAs and never interpolate `${{ ... }}` directly inside
  `run:` scripts (pass inputs/outputs through `env:`).
- Follow `.editorconfig` (tabs for `*.mjs`, 2 spaces for `*.yml` / `*.json`, LF).
- Run `npm run lint:syntax && npm test` before opening a PR.

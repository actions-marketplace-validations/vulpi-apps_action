# Contributing to `vulpi-apps/action`

Thank you for contributing to the Vulpi ecosystem!

## Prerequisites

- Node.js `>= 20` (no external npm packages required)
- `tar` (standard on Linux, macOS, and Windows 10+/Server 2022)

## Local Verification

```bash
npm run lint:syntax
npm test
```

## Pull Request Guidelines

1. Branch from `main` using a descriptive topic branch (e.g. `feat/...`, `fix/...`).
2. Add focused unit tests in `test/*.test.mjs` using `node:test`.
3. Pin any GitHub Actions references to full 40-character commit SHAs and pass
   all workflow variables via `env:` instead of inline `${{ ... }}` in `run:`.
4. Ensure `CI Gate` and `MegaLinter` pass cleanly on your PR.

# Changelog

All notable changes to `vulpi-apps/action` are documented in this file.

## [0.1.0] - 2026-12-12

### Added

- Initial `vulpi-apps/action` composite GitHub Action (`action.yml`).
- Cross-platform `vulpi` CLI release downloader with SHA-256 verification and
  safe archive extraction for `linux-x86_64`, `linux-arm64`, `darwin-x86_64`,
  `darwin-arm64`, `windows-x86_64`, and `windows-arm64`.
- Automatic fallback to building `cmd/vulpi` from `vulpi-apps/vulpi` source when
  `build-from-source: true` or when a release asset is absent for a target.
- Support for `check`, `build`, and `bundle` modes, optional
  `frontend-build-command`, deterministic `SHA256SUMS`, optional Ed25519-signed
  ADR-0008 `updater-manifest.json`, and `actions/upload-artifact` integration.
- Pure Node.js unit test suite (`node --test`) and multi-OS CI + MegaLinter.

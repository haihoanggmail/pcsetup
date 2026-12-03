## v2.1.0 – Stability Fix

- Sửa khóa phiên, cache ngoài, Rescue launcher, cấu hình nguồn tập trung, GitHub Pages, timeout và safe mode.
- Bổ sung kiểm tra ZIP, hủy/rollback portable, schema fallback và kiểm tra lại khi resume.
- Xem `docs/V2.1-TEST-REPORT.md` để biết phạm vi đã kiểm tra và các giới hạn còn lại.

# Changelog

## [2.0.0] - 2026-12-03
### Added
- **Multi-Source Download Manager** in `runner/Install-HachihiApps.ps1`: cache/rescue -> website -> official -> GitHub Releases -> Google Drive (with HTML/magic-byte verification, `.part` atomic download, anti-Zip-Slip, `404` fast-skip, and `429` Retry-After backoff).
- **Safe Parallel Scheduler & MSI 1618 Retry**: Up to 3 workers (`max_workers: 3`) with resource-group locks (`msi-installer`, `font-install`, `windows-feature`), dependency cycle protection, and worker-freeing backoff for MSI `1618`.
- **Resumable Checkpoints & CLI Rescue Mode**: `-Resume`, `-ResumeSessionId`, `-RescueMode`, `-ExternalCachePath` with atomic JSON checkpoint writes.
- **Dual-Layer Website Redundancy**: `src/modules/repositoryManager.js`, configurable Vite `VITE_BASE_PATH` / `VITE_DISABLE_ANALYTICS`, multi-source Runner fetch, and Rescue ZIP links in the UI.
- **Automation & CI**: `scripts/sync-runner.mjs`, `scripts/validate-catalog.mjs`, `scripts/build-rescue-package.mjs`, `.github/workflows/validate.yml`, `.github/workflows/release.yml`, and automated Node + PowerShell tests.
- **V2 UI Progress Enhancements**: Source badges (`Cache`, `Website`, `GitHub`, `Google Drive`), real MB download progress, active worker count (`X/3 luồng`), resilient Bridge reconnection indicator, Error Details modal, Open Logs button, and non-intrusive manual reboot reminder.

### Changed
- Upgraded catalog schemas cleanly with backward compatibility (`schemaVersion: 1` + `catalog_schema: 2`).
- Normalized local font archive paths (`/fonts/abc-tcvn3.zip`, `/fonts/vni-fonts.zip`) and updated Python WinGet ID to `Python.Python.3.13`.
- Hardened UniKey portable install with safe backup/rollback and desktop shortcut repair without terminating unrelated running processes.

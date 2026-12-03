# Security Notes — HACHIHI PC Setup V2

## 1. Download Allowlist & Transport Security
- All remote downloads require `https://` (`require_https: true`). Plain `http://` is rejected unless explicitly enabled on loopback `127.0.0.1` / `localhost` for local development.
- Download URLs (and HTTP redirect targets) are checked against `security.allowed_download_domains` configured in `public/catalog/runner-config.json` (plus any valid HTTPS `website.base_url` / `fallback_urls`).
- Files are downloaded into temporary `.part` files and atomically promoted only after passing validation checks.

## 2. Artifact Integrity & Archive Safety
- Zero-byte payloads and HTML error pages disguised as binaries/archives (`<!DOCTYPE html`, `<html`) are rejected automatically.
- Magic byte verification validates ZIP (`PK`), PE executables (`MZ`), and MSI/OLE compounds before extraction or execution.
- Size caps (`max_download_bytes`, `max_extract_bytes`) protect against oversized responses and ZIP bombs.
- ZIP extraction rejects Zip Slip path traversal (`..`, rooted paths, or destinations escaping the extraction directory) and verifies `expected_files` (e.g., `UniKeyNT.exe`).
- SHA-256 checksums and Authenticode digital signatures (`Get-AuthenticodeSignature`) are checked when provided or required by catalog policy.

## 3. PowerShell 5.1 Execution & Injection Prevention
- The Runner uses array-based arguments (`Start-Process` / `& cmd @args`), never `Invoke-Expression` or string-concatenated shell execution (`cmd /c`) on catalog fields or user input.
- Path inputs (`install_path`, `executable`, `artifact.path`) reject `..` traversal and unsupported characters.
- Legacy V1/V2 Runner parity is enforced via `npm run sync:runner` (SHA-256 verified) before build and CI validation.

## 4. Privilege & System Boundaries
- Per-app privilege handling: User-scope portable apps (e.g. `UniKey`) and user fonts run without unnecessary system corruption, and the Runner never kills an active `UniKeyNT.exe` process outside the target path.
- Reboot safety: The Runner detects pending Windows reboots and records `reboot_required` or `success_with_warning`, **never** forcing an automatic Windows restart.
- Local HTTP Live Bridge (`127.0.0.1:47832`) binds strictly to loopback (`127.0.0.1`), validates `X-Hachihi-Token` per session, and avoids arbitrary CORS wildcards for control commands.
- No secrets or private API tokens belong in `apps.json`, `repositories.json`, `runner-config.json`, or client-side code; server webhooks use Vercel environment variables (`GAS_WEBHOOK_URL`, `GAS_SECRET`).

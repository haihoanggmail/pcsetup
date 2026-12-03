# Multi-Source Repositories & Dual-Layer Redundancy (V2)

HACHIHI PC Setup V2 uses two independent redundancy layers so installations succeed even when a primary website or CDN is unreachable.

## Layer 1: Software & Asset Download Fallback (`runner/Install-HachihiApps.ps1`)
When downloading portable packages, fonts, or direct installers, the Runner resolves sources in strict reliability order:
1. **Local Cache / External Rescue (`cache`)**: Checks `-ExternalCachePath` (e.g. `packages/` inside Rescue ZIP) and `%LOCALAPPDATA%\HACHIHI\Cache` first.
2. **Primary Website (`website`)**: Uses `repositories.website.base_url` (or the `.cmd` origin when `base_url` is `HACHIHI_WEBSITE_URL`) and any `fallback_urls`.
3. **Official Vendor (`official`)**: If declared on the catalog item and listed in `allowed_download_domains`.
4. **GitHub Releases (`github`)**: Resolves `<github.base_url>/<release_tag>/<asset_filename>` via `repositories.github.assets`.
5. **Google Drive (`google_drive`)**: Resolves public Google Drive file IDs (`https://drive.google.com/uc?export=download&id=...`) with confirmation-token handling for virus-scan interstitial HTML pages.

Fast-fail & Backoff rules:
- HTTP `404` / `410` skips immediately to the next mirror without wasting retries.
- HTTP `429` honors `Retry-After` or applies exponential backoff before falling back.

## Layer 2: Website & Launcher Redundancy
If the primary website is down or blocked:
1. **GitHub Pages Static Mirror**: Built with `VITE_BASE_PATH=/pc-setup/` and `VITE_DISABLE_ANALYTICS=1` so the full web UI runs cleanly on `https://<org>.github.io/<repo>/`.
2. **Runner Multi-Source Fetch**: The frontend (`src/modules/repositoryManager.js`) fetches `Install-HachihiApps.ps1` from `website` → `website.fallback_urls` → `github.runner_url`.
3. **Offline/Hybrid Rescue Package (`HACHIHI-PC-Setup-Rescue.zip`)**: Hosted on GitHub Releases and Google Drive with an interactive `Start.cmd` launcher and offline `packages/` (`Unikey.zip`, `abc-tcvn3.zip`, `vni-fonts.zip`).

## Configuring Production Placeholders
Before publishing to production, replace placeholders in `public/catalog/repositories.json` (and matching `repositories` block in `public/catalog/apps.json`):
- `repositories.website.base_url`: Replace `"HACHIHI_WEBSITE_URL"` with your production HTTPS URL (e.g. `"https://pcsetup.hachihi.vn"`).
- `repositories.google_drive.rescue_zip_id`: Replace `"DRIVE_FILE_ID_RESCUE"` with the public Google Drive file ID for `HACHIHI-PC-Setup-Rescue.zip`.
- `repositories.google_drive.files.*`: Replace `"DRIVE_FILE_ID_UNIKEY"`, `"DRIVE_FILE_ID_ABC"`, `"DRIVE_FILE_ID_VNI"` with their public Drive file IDs.
- Validate strict production readiness with: `node scripts/validate-catalog.mjs --strict`.

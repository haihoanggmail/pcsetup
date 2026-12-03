# Deployment Guide — HACHIHI PC Setup V2

## 1. Local Development
```bash
npm install
npm run sync:runner
npm run validate:catalog
npm run dev
```

## 2. Pre-Release Checklist
1. Edit `runner/Install-HachihiApps.ps1` only (never hand-edit `public/runner/Install-HachihiApps.ps1`).
2. Run `npm run sync:runner` to sync and verify SHA-256 parity.
3. Update `public/catalog/repositories.json` & `public/catalog/apps.json` with production domain and Google Drive IDs (if applicable).
4. Run `npm run validate:catalog` (use `node scripts/validate-catalog.mjs --strict` for production releases).
5. Run `npm test` and `npm run build`.
6. Generate the Rescue package: `npm run build:rescue` -> outputs `dist-rescue/HACHIHI-PC-Setup-Rescue.zip` and `dist-rescue/SHA256SUMS.txt`.

## 3. Hosting Channels
### Primary Hosting (Vercel / Node)
- Deploy root repository directly (`npm run build` produces `dist/`, `/api/log.js` handles telemetry).
- Set `GAS_WEBHOOK_URL` and `GAS_SECRET` in Vercel environment variables if webhook logging is desired.

### Backup Website (GitHub Pages)
Build with repository subpath and static analytics opt-out:
```bash
VITE_BASE_PATH=/pc-setup/ VITE_DISABLE_ANALYTICS=1 npm run build
```
The GitHub Actions workflow `.github/workflows/release.yml` automatically builds and publishes to GitHub Pages and attaches `HACHIHI-PC-Setup-Rescue.zip` + individual ZIP mirrors to GitHub Releases on version tags (`v*`).

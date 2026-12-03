import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import JSZip from 'jszip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(__dirname, '..');

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function buildSelectionForIds(catalog, reposDoc, runnerCfg, ids, presetName) {
  const idSet = new Set(ids);
  const apps = (catalog.apps || [])
    .filter((a) => a.enabled && a.type !== 'font-group' && idSet.has(a.id))
    .map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      install_method: a.install_method || (a.type === 'winget' ? 'winget' : a.type),
      ...(a.packageId ? { packageId: a.packageId } : {}),
      ...(a.featureName ? { featureName: a.featureName } : {}),
      ...(a.downloadUrl ? { downloadUrl: a.downloadUrl } : {}),
      ...(Array.isArray(a.downloadUrls) ? { downloadUrls: a.downloadUrls } : {}),
      ...(a.sha256 ? { sha256: a.sha256 } : {}),
        ...(a.artifact ? { artifact: a.artifact } : {}),
        ...(a.fallback ? { fallback: a.fallback } : {}),
        ...(a.architectures ? { architectures: a.architectures } : {}),
        ...(a.silentArgs ? { silentArgs: a.silentArgs } : {}),
      description: a.description,
      ...(a.version ? { version: a.version } : {}),
      ...(a.file_name ? { file_name: a.file_name } : {}),
      ...(a.file_type ? { file_type: a.file_type } : {}),
      ...(Array.isArray(a.expected_files) ? { expected_files: a.expected_files } : {}),
      ...(Array.isArray(a.sources) ? { sources: a.sources } : {}),
      ...(a.install_path ? { install_path: a.install_path } : {}),
      ...(a.executable ? { executable: a.executable } : {}),
      ...(typeof a.create_desktop_shortcut === 'boolean' ? { create_desktop_shortcut: a.create_desktop_shortcut } : {}),
      ...(a.shortcut_name ? { shortcut_name: a.shortcut_name } : {}),
      ...(typeof a.launch_after_install === 'boolean' ? { launch_after_install: a.launch_after_install } : {}),
      ...(typeof a.auto_update === 'boolean' ? { auto_update: a.auto_update } : {}),
      ...(a.parallelPolicy ? { parallelPolicy: a.parallelPolicy } : {}),
      ...(Array.isArray(a.dependsOn) && a.dependsOn.length ? { dependsOn: a.dependsOn } : {}),
      ...(a.resourceGroup ? { resourceGroup: a.resourceGroup } : {}),
      ...(typeof a.requiresAdmin === 'boolean' ? { requiresAdmin: a.requiresAdmin } : {}),
      ...(typeof a.requiresReboot === 'boolean' ? { requiresReboot: a.requiresReboot } : {})
    }));

  return {
    schemaVersion: 1,
    catalogSchema: catalog.catalog_schema || 2,
    releaseVersion: catalog.release_version || reposDoc?.release_version || '2.1.0',
    // Runner creates a unique session ID per launch; presets are reusable.
    generatedAt: new Date().toISOString(),
    source: `HACHIHI Rescue (${presetName})`,
    repositories: reposDoc?.repositories || catalog.repositories || {},
    runnerConfig: { ...(runnerCfg || {}), offline_only: presetName === 'offline-essentials' },
    options: {
      updateWingetFirst: false,
      createDesktopShortcut: true
    },
    apps
  };
}

function buildStartCmdContent() {
  return [
    '@echo off',
    'chcp 65001 >nul',
    'title HACHIHI PC Setup V2 - Rescue Mode',
    'setlocal DisableDelayedExpansion',
    'set "ROOT=%~dp0"',
    'if "%ROOT:~-1%"=="\\" set "ROOT=%ROOT:~0,-1%"',
    'where powershell.exe >nul 2>&1',
    'if errorlevel 1 (',
    '  echo Khong tim thay PowerShell tren may nay.',
    '  pause',
    '  exit /b 1',
    ')',
    ':menu',
    'cls',
    'echo ============================================================',
    'echo   HACHIHI PC SETUP V2 - GOI CUU HO (RESCUE PACKAGE)',
    'echo ============================================================',
    'echo.',
    'echo   [1] Co ban (Chrome, Zalo, UniKey, 7-Zip, Font ABC + VNI)',
    'echo   [2] Van phong (Them LibreOffice, Everything)',
    'echo   [3] Ky thuat / Dev (VS Code, Git, Node.js, PowerToys, UniKey)',
    'echo   [4] Chi cai Offline Packages (UniKey + Font ABC/VNI)',
    'echo   [5] Tiep tuc phien cai dat do dang (-Resume)',
    'echo   [0] Thoat',
    'echo.',
    'choice /c 123450 /n /m "Chon che do [1-5, 0]: "',
    'set "CHOICE=%errorlevel%"',
    'if "%CHOICE%"=="6" set "CHOICE=0"',
    'if "%CHOICE%"=="0" exit /b 0',
    'if "%CHOICE%"=="1" (',
    '  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\\Install-HachihiApps.ps1" -SelectionPath "%ROOT%\\presets\\basic.json" -ExternalCachePath "%ROOT%\\packages" -LogRoot "%ROOT%"',
    '  goto done',
    ')',
    'if "%CHOICE%"=="2" (',
    '  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\\Install-HachihiApps.ps1" -SelectionPath "%ROOT%\\presets\\office.json" -ExternalCachePath "%ROOT%\\packages" -LogRoot "%ROOT%"',
    '  goto done',
    ')',
    'if "%CHOICE%"=="3" (',
    '  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\\Install-HachihiApps.ps1" -SelectionPath "%ROOT%\\presets\\technical.json" -ExternalCachePath "%ROOT%\\packages" -LogRoot "%ROOT%"',
    '  goto done',
    ')',
    'if "%CHOICE%"=="4" (',
    '  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\\Install-HachihiApps.ps1" -SelectionPath "%ROOT%\\presets\\offline-essentials.json" -ExternalCachePath "%ROOT%\\packages" -LogRoot "%ROOT%"',
    '  goto done',
    ')',
    'if "%CHOICE%"=="5" (',
    '  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\\Install-HachihiApps.ps1" -Resume -ExternalCachePath "%ROOT%\\packages" -LogRoot "%ROOT%"',
    '  goto done',
    ')',
    'echo Lua chon khong hop le.',
    'timeout /t 2 >nul',
    'goto menu',
    ':done',
    'set "RESULT=%errorlevel%"',
    'echo.',
    'echo Nhan phim bat ky de thoat...',
    'pause >nul',
    'exit /b %RESULT%'
  ].join('\r\n');
}

function buildReadmeTxt(releaseVersion) {
  return [
    `HACHIHI PC SETUP V${releaseVersion} - RESCUE PACKAGE (GOI CUU HO)`,
    '============================================================',
    '',
    'Huong dan su dung nhanh (Windows 10 / 11):',
    '1. Giai nen toan bo file ZIP nay vao mot thu muc (vi du: Desktop\\HACHIHI-Rescue).',
    '2. Nhan dup vao file Start.cmd de mo menu cai dat.',
    '3. Chon cau hinh [1] Co ban, [2] Van phong, [3] Ky thuat, hoac [4] Chi cai Offline.',
    '   - Neu may khong co mang, muc [4] se cai truc tiep UniKey & Font tu thu muc packages\\.',
    '   - Neu phien truoc bi gian doan, chon [5] de tiep tuc phan con lai (-Resume).',
    '',
    'Thanh phan ben trong:',
    '- Start.cmd                : Launcher menu tuong tac Rescue Mode',
    '- Install-HachihiApps.ps1  : PowerShell 5.1 Runner V2',
    '- selection.json           : Cau hinh mac dinh (presets/offline-essentials.json)',
    '- presets/*.json           : Cac bo phan mem chon san',
    '- packages/                : Goi cai dat offline (UniKey, Font ABC, Font VNI)',
    '- catalog/                 : Danh muc ung dung, font & cau hinh nguon du phong',
    '',
    'Ho tro ky thuat Hachihi.vn - Hotline: 0933 842 126'
  ].join('\r\n');
}

export async function buildRescuePackage({ rootDir = defaultRoot, outDir = path.join(defaultRoot, 'dist-rescue') } = {}) {
  const runnerPath = path.join(rootDir, 'runner', 'Install-HachihiApps.ps1');
  const publicDir = path.join(rootDir, 'public');
  const appsPath = path.join(publicDir, 'catalog', 'apps.json');
  const fontRepoPath = path.join(publicDir, 'catalog', 'font-repo.json');
  const reposPath = path.join(publicDir, 'catalog', 'repositories.json');
  const runnerCfgPath = path.join(publicDir, 'catalog', 'runner-config.json');

  const requiredAssets = [
    { src: path.join(publicDir, 'assets', 'Unikey.zip'), zipPath: 'packages/Unikey.zip' },
    { src: path.join(publicDir, 'fonts', 'abc-tcvn3.zip'), zipPath: 'packages/abc-tcvn3.zip' },
    { src: path.join(publicDir, 'fonts', 'vni-fonts.zip'), zipPath: 'packages/vni-fonts.zip' }
  ];

  for (const f of [runnerPath, appsPath, fontRepoPath, reposPath, runnerCfgPath, ...requiredAssets.map((a) => a.src)]) {
    if (!fs.existsSync(f)) {
      throw new Error(`Missing required file for Rescue package: ${f}`);
    }
  }

  const catalog = JSON.parse(fs.readFileSync(appsPath, 'utf8'));
  const reposDoc = JSON.parse(fs.readFileSync(reposPath, 'utf8'));
  const runnerCfg = JSON.parse(fs.readFileSync(runnerCfgPath, 'utf8'));
  const releaseVersion = catalog.release_version || reposDoc.release_version || '2.1.0';

  const presets = {
    basic: ['google-chrome', 'zalo', 'unikey', '7zip', 'abc-tcvn3-pack', 'vni-fonts-pack'],
    office: ['google-chrome', 'zalo', 'unikey', 'libreoffice', '7zip', 'everything', 'abc-tcvn3-pack', 'vni-fonts-pack'],
    technical: ['google-chrome', 'telegram', 'unikey', '7zip', 'powertoys', 'everything', 'vscode', 'git', 'nodejs-lts', 'design-basic-fonts-pack'],
    'offline-essentials': ['unikey', 'abc-tcvn3-pack', 'vni-fonts-pack']
  };

  const zip = new JSZip();
  zip.file('Start.cmd', buildStartCmdContent());
  zip.file('Install-HachihiApps.ps1', fs.readFileSync(runnerPath));
  zip.file('repositories.json', fs.readFileSync(reposPath));
  zip.file('runner-config.json', fs.readFileSync(runnerCfgPath));
  zip.file('catalog/apps.json', fs.readFileSync(appsPath));
  zip.file('catalog/font-repo.json', fs.readFileSync(fontRepoPath));
  zip.file('README.txt', buildReadmeTxt(releaseVersion));

  const defaultSelection = buildSelectionForIds(catalog, reposDoc, runnerCfg, presets['offline-essentials'], 'offline-essentials');
  zip.file('selection.json', JSON.stringify(defaultSelection, null, 2));

  for (const [presetName, ids] of Object.entries(presets)) {
    const sel = buildSelectionForIds(catalog, reposDoc, runnerCfg, ids, presetName);
    zip.file(`presets/${presetName}.json`, JSON.stringify(sel, null, 2));
  }

  for (const asset of requiredAssets) {
    zip.file(asset.zipPath, fs.readFileSync(asset.src));
  }

  fs.mkdirSync(outDir, { recursive: true });
  const zipName = reposDoc?.repositories?.github?.rescue_zip_name || 'HACHIHI-PC-Setup-Rescue.zip';
  const outZipPath = path.join(outDir, zipName);
  const zipBuf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  fs.writeFileSync(outZipPath, zipBuf);

  const zipHash = sha256Buffer(zipBuf);
  const checksums = [
    `${zipHash}  ${zipName}`,
    ...requiredAssets.filter((a) => path.basename(a.src).toLowerCase() !== 'unikey.zip').map((a) => `${sha256Buffer(fs.readFileSync(a.src))}  ${path.basename(a.src)}`),
    `${sha256Buffer(fs.readFileSync(runnerPath))}  Install-HachihiApps.ps1`
  ].join('\n') + '\n';
  const checksumPath = path.join(outDir, 'SHA256SUMS.txt');
  fs.writeFileSync(checksumPath, checksums, 'utf8');

  return { outZipPath, checksumPath, sha256: zipHash, bytes: zipBuf.length, entriesCount: Object.keys(zip.files).length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  buildRescuePackage()
    .then((res) => {
      console.log(`[build-rescue] OK -> ${path.relative(defaultRoot, res.outZipPath)} (${res.bytes} bytes, ${res.entriesCount} entries, sha256: ${res.sha256.slice(0, 12)}...)`);
    })
    .catch((err) => {
      console.error(`[build-rescue] ERROR: ${err.message}`);
      process.exit(1);
    });
}

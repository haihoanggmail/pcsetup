import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(__dirname, '..');

const VALID_TYPES = new Set([
  'winget',
  'font',
  'font-group',
  'multi_source_download',
  'windows_feature',
  'direct_msi',
  'direct_exe'
]);

const VALID_METHODS = new Set([
  'winget',
  'font',
  'font-group',
  'multi_source_download',
  'windows_feature',
  'direct_msi',
  'direct_exe'
]);

const VALID_PARALLEL_POLICIES = new Set(['auto', 'parallel', 'serial']);
const VALID_RESOURCE_GROUPS = new Set([
  'independent',
  'msi-installer',
  'system-runtime',
  'windows-feature',
  'portable',
  'font-install',
  'winget-install'
]);

const PLACEHOLDER_REGEX = /^(HACHIHI_WEBSITE_URL|DRIVE_FILE_ID_[A-Z0-9_]+|YOUR_[A-Z0-9_]+|REPLACE_ME|TODO|CHANGEME)$/i;
const SECRET_PATTERNS = [
  /ghp_[A-Za-z0-9]{20,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /AIzaSy[0-9A-Za-z\-_]{20,}/,
  /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /xox[baprs]-[0-9A-Za-z-]{10,}/
];

function readJsonStrict(filePath, errors) {
  if (!fs.existsSync(filePath)) {
    errors.push(`Missing required file: ${filePath}`);
    return null;
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const rx of SECRET_PATTERNS) {
    if (rx.test(raw)) {
      errors.push(`Potential secret/token detected in ${filePath}`);
    }
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    errors.push(`Invalid JSON in ${filePath}: ${err.message}`);
    return null;
  }
}

function hasPathTraversal(val) {
  if (typeof val !== 'string') return false;
  return val.includes('..') || val.includes('\0');
}

function checkCycles(apps, errors) {
  const byId = new Map(apps.map((a) => [a.id, a]));
  const visiting = new Set();
  const visited = new Set();

  function dfs(id, trail) {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      errors.push(`Dependency cycle detected: ${[...trail, id].join(' -> ')}`);
      return;
    }
    visiting.add(id);
    const app = byId.get(id);
    const deps = Array.isArray(app?.dependsOn) ? app.dependsOn : [];
    for (const depId of deps) {
      if (!byId.has(depId)) {
        errors.push(`App "${id}" depends on unknown app "${depId}"`);
      } else {
        dfs(depId, [...trail, id]);
      }
    }
    visiting.delete(id);
    visited.add(id);
  }

  for (const app of apps) {
    dfs(app.id, []);
  }
}

export function validateAll({ rootDir = defaultRoot, strict = false } = {}) {
  const errors = [];
  const warnings = [];
  const publicDir = path.join(rootDir, 'public');

  const appsPath = path.join(publicDir, 'catalog', 'apps.json');
  const fontRepoPath = path.join(publicDir, 'catalog', 'font-repo.json');
  const reposPath = path.join(publicDir, 'catalog', 'repositories.json');
  const runnerCfgPath = path.join(publicDir, 'catalog', 'runner-config.json');

  const catalog = readJsonStrict(appsPath, errors);
  const fontRepo = readJsonStrict(fontRepoPath, errors);
  const reposDoc = readJsonStrict(reposPath, errors);
  const runnerCfg = readJsonStrict(runnerCfgPath, errors);

  if (catalog) {
    if (catalog.schemaVersion !== 1 && catalog.catalog_schema !== 2) {
      errors.push('apps.json must include schemaVersion: 1 or catalog_schema: 2');
    }
    if (!Array.isArray(catalog.categories) || !Array.isArray(catalog.apps)) {
      errors.push('apps.json must contain categories[] and apps[] arrays');
    } else {
      const catIds = new Set(catalog.categories.map((c) => c.id));
      const seenIds = new Set();
      const ghAssets = reposDoc?.repositories?.github?.assets || {};

      for (const app of catalog.apps) {
        if (!app || typeof app !== 'object') {
          errors.push('Invalid non-object item inside apps[]');
          continue;
        }
        if (!app.id || !app.name || !app.category) {
          errors.push(`App missing id/name/category: ${app.id || '(unknown)'}`);
          continue;
        }
        if (seenIds.has(app.id)) {
          errors.push(`Duplicate app id: ${app.id}`);
        }
        seenIds.add(app.id);

        if (!catIds.has(app.category)) {
          errors.push(`App "${app.id}" references unknown category "${app.category}"`);
        }
        if (!VALID_TYPES.has(app.type)) {
          errors.push(`App "${app.id}" has unsupported type "${app.type}"`);
        }
        if (app.install_method && !VALID_METHODS.has(app.install_method)) {
          errors.push(`App "${app.id}" has unsupported install_method "${app.install_method}"`);
        }
        if (app.parallelPolicy && !VALID_PARALLEL_POLICIES.has(app.parallelPolicy)) {
          errors.push(`App "${app.id}" has invalid parallelPolicy "${app.parallelPolicy}"`);
        }
        if (app.resourceGroup && !VALID_RESOURCE_GROUPS.has(app.resourceGroup)) {
          errors.push(`App "${app.id}" has invalid resourceGroup "${app.resourceGroup}"`);
        }

        if (app.type === 'winget' && (!app.packageId || typeof app.packageId !== 'string' || !app.packageId.trim())) {
          errors.push(`WinGet app "${app.id}" is missing packageId`);
        }
        if (app.type === 'windows_feature' && (!app.featureName || typeof app.featureName !== 'string')) {
          errors.push(`Windows feature "${app.id}" is missing featureName`);
        }

        if ((app.type === 'direct_msi' || app.type === 'direct_exe') && app.silentArgs !== undefined) {
          if (!Array.isArray(app.silentArgs) && typeof app.silentArgs !== 'string') {
            errors.push(`Direct installer "${app.id}" has invalid silentArgs`);
          }
          const argStr = Array.isArray(app.silentArgs) ? app.silentArgs.join(' ') : String(app.silentArgs);
          if (/[;&|`$<>]/.test(argStr)) {
            errors.push(`Direct installer "${app.id}" silentArgs contains unsafe shell characters`);
          }
        }

        const pathsToCheck = [
          app.downloadUrl,
          app.artifact?.path,
          app.install_path,
          app.executable,
          ...(Array.isArray(app.downloadUrls) ? app.downloadUrls : []),
          ...(Array.isArray(app.sources) ? app.sources.flatMap((s) => [s?.path, s?.url]) : [])
        ].filter(Boolean);

        for (const p of pathsToCheck) {
          if (hasPathTraversal(p)) {
            errors.push(`Path traversal detected in app "${app.id}": ${p}`);
          }
        }

        if (app.type === 'multi_source_download') {
          if (!Array.isArray(app.sources) || app.sources.length < 2) {
            errors.push(`Multi-source app "${app.id}" must declare at least 2 sources`);
          }
          if (!app.install_path || !app.executable) {
            errors.push(`Multi-source app "${app.id}" requires install_path and executable`);
          }
        }

        if (Array.isArray(app.sources)) {
          for (const src of app.sources) {
            if (!src || !src.type) {
              errors.push(`App "${app.id}" has source entry missing type`);
              continue;
            }
            const rel = src.path || '';
            if (src.type === 'website' && rel.startsWith('/')) {
              const diskPath = path.join(publicDir, rel.replace(/^\/+/, ''));
              if (!fs.existsSync(diskPath)) {
                errors.push(`Website asset missing on disk for "${app.id}": public${rel}`);
              }
            }
            if (src.type === 'github' && rel.startsWith('/') && reposDoc) {
              if (!ghAssets[rel]) {
                errors.push(`GitHub release asset mapping missing in repositories.json for "${rel}" (app "${app.id}")`);
              }
            }
          }
        }

        if (app.type === 'font' && app.enabled && app.downloadUrl?.startsWith('/')) {
          const diskPath = path.join(publicDir, app.downloadUrl.replace(/^\/+/, ''));
          if (!fs.existsSync(diskPath)) {
            errors.push(`Font archive missing on disk for "${app.id}": public${app.downloadUrl}`);
          }
        }
      }

      checkCycles(catalog.apps, errors);
    }
  }

  if (fontRepo) {
    if (!Array.isArray(fontRepo.collections)) {
      errors.push('font-repo.json must contain collections[] array');
    } else {
      const seenFonts = new Set();
      for (const col of fontRepo.collections) {
        if (!col.id || !col.name) {
          errors.push(`font-repo collection missing id/name`);
          continue;
        }
        if (seenFonts.has(col.id)) {
          errors.push(`Duplicate font-repo id: ${col.id}`);
        }
        seenFonts.add(col.id);
        for (const p of [col.repoPath, col.rawUrl, ...(col.downloadUrls || [])].filter(Boolean)) {
          if (hasPathTraversal(p)) {
            errors.push(`Path traversal detected in font-repo "${col.id}": ${p}`);
          }
          if (p.startsWith('/')) {
            const diskPath = path.join(publicDir, p.replace(/^\/+/, ''));
            if (!fs.existsSync(diskPath)) {
              errors.push(`Font-repo asset missing on disk for "${col.id}": public${p}`);
            }
          }
        }
      }
    }
  }

  if (reposDoc) {
    const r = reposDoc.repositories || {};
    if (!r.website || !r.github || !r.google_drive) {
      errors.push('repositories.json must configure website, github, and google_drive');
    } else {
      const checkPlaceholder = (label, value) => {
        if (!value || PLACEHOLDER_REGEX.test(String(value).trim())) {
          const msg = `Placeholder value configured for ${label}: "${value || ''}"`;
          if (strict) errors.push(msg);
          else warnings.push(msg);
        }
      };
      checkPlaceholder('repositories.website.base_url', r.website.base_url);
      checkPlaceholder('repositories.google_drive.rescue_zip_id', r.google_drive.rescue_zip_id);
      for (const [assetPath, fileId] of Object.entries(r.google_drive.files || {})) {
        checkPlaceholder(`repositories.google_drive.files[${assetPath}]`, fileId);
      }
    }
  }

  if (runnerCfg) {
    const maxWorkers = Number(runnerCfg.scheduler?.max_workers);
    if (!Number.isFinite(maxWorkers) || maxWorkers < 1 || maxWorkers > 3) {
      errors.push('runner-config.json scheduler.max_workers must be between 1 and 3');
    }
    if (!Array.isArray(runnerCfg.security?.allowed_download_domains) || runnerCfg.security.allowed_download_domains.length === 0) {
      errors.push('runner-config.json security.allowed_download_domains must be a non-empty array');
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const strict = process.argv.includes('--strict');
  const result = validateAll({ strict });
  for (const w of result.warnings) {
    console.warn(`[validate-catalog] WARN: ${w}`);
  }
  if (!result.ok) {
    for (const e of result.errors) {
      console.error(`[validate-catalog] ERROR: ${e}`);
    }
    process.exit(1);
  }
  console.log(`[validate-catalog] OK (strict=${strict}, warnings=${result.warnings.length})`);
}

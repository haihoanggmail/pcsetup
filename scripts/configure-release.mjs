// Called only in GitHub release workflow: produce a coherent config for this repo/tag.
import fs from 'node:fs';
const repo = process.env.GITHUB_REPOSITORY;
const tag = process.env.HCH_RELEASE_TAG;
const sha = process.env.GITHUB_SHA;
if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '') || !tag || !/^[\w.\/-]+$/.test(tag) || !/^[a-f0-9]{40}$/i.test(sha || '')) throw new Error('Invalid GitHub release metadata');
const [owner,name] = repo.split('/');
const pagesBase = name.toLowerCase() === `${owner.toLowerCase()}.github.io` ? '/' : `/${name}/`;
const file = 'public/catalog/repositories.json';
const doc = JSON.parse(fs.readFileSync(file,'utf8'));
Object.assign(doc.repositories.github, {
  base_url: `https://github.com/${repo}/releases/download`,
  release_tag: tag,
  runner_url: `https://raw.githubusercontent.com/${repo}/${sha}/runner/Install-HachihiApps.ps1`,
  pages_url: `https://${owner.toLowerCase()}.github.io${pagesBase}`
});
fs.writeFileSync(file,JSON.stringify(doc,null,2)+'\n');
if (process.env.GITHUB_ENV) fs.appendFileSync(process.env.GITHUB_ENV,`VITE_BASE_PATH=${pagesBase}\n`);
console.log(`Release config: ${repo} ${tag} ${pagesBase}`);

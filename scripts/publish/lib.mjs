import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const PACKAGES_DIR = join(REPO_ROOT, 'packages');
export const REGISTRY = 'https://registry.npmjs.org/';
export const SCOPE = '@fetch-tools';
export const NPMRC_PATH = join(REPO_ROOT, '.npmrc');
export const NPM_CACHE = join(REPO_ROOT, '.npm-cache');

export function ensureNpmCache() {
  mkdirSync(NPM_CACHE, { recursive: true });
  return NPM_CACHE;
}

export function withCache(args) {
  return [...args, `--cache=${ensureNpmCache()}`];
}

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function writeJson(path, data) {
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

export function isValidSemver(version) {
  return SEMVER_RE.test(version);
}

export function listPackageDirs() {
  return readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(PACKAGES_DIR, entry.name))
    .filter((dir) => existsSync(join(dir, 'package.json')));
}

export function loadPublishablePackages() {
  const all = listPackageDirs().map((dir) => ({ dir, pkg: readJson(join(dir, 'package.json')) }));
  const skipped = all.filter(({ pkg }) => pkg.private === true).map(({ pkg }) => pkg.name);
  return { packages: all.filter(({ pkg }) => pkg.private !== true), skipped };
}

export function internalDependencyNames(pkg) {
  const names = new Set();
  for (const bucket of [pkg.dependencies, pkg.optionalDependencies, pkg.peerDependencies]) {
    if (!bucket) continue;
    for (const name of Object.keys(bucket)) {
      if (name.startsWith(`${SCOPE}/`)) names.add(name);
    }
  }
  return [...names];
}

export function topoSort(packages) {
  const byName = new Map(packages.map((item) => [item.pkg.name, item]));
  const remaining = new Set(packages.map((item) => item.pkg.name));
  const ordered = [];
  while (remaining.size) {
    const ready = [...remaining]
      .filter((name) => {
        const deps = internalDependencyNames(byName.get(name).pkg).filter((dep) => byName.has(dep));
        return deps.every((dep) => !remaining.has(dep));
      })
      .sort();
    if (!ready.length) {
      throw new Error(`检测到包间循环依赖，无法排序：${[...remaining].join(', ')}`);
    }
    for (const name of ready) {
      remaining.delete(name);
      ordered.push(byName.get(name));
    }
  }
  return ordered;
}

export function rangeIncludes(range, version) {
  const clean = range.trim();
  if (clean === version || clean === `>=${version}`) return true;
  const match = clean.match(/^([~^])(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?$/);
  if (!match) return null;
  const [, op, major, minor, patch, rangePrerelease] = match;
  const [base, prerelease] = version.split('-');
  const [vMajor, vMinor, vPatch] = base.split('.').map(Number);
  if (prerelease) {
    // 预发布版本只被锚点完全相同的预发布范围覆盖，如 ^0.2.0-beta.0 覆盖 0.2.0-beta.0
    return Boolean(rangePrerelease) && `${major}.${minor}.${patch}-${rangePrerelease}` === version;
  }
  // 稳定版本可以被同 base 的预发布范围覆盖（npm 语义：^0.2.0-beta.0 允许 0.2.0 正式版）
  if (vMajor !== Number(major)) return false;
  if (op === '^') {
    if (major === '0') return vMinor === Number(minor) && vPatch >= Number(patch);
    return true;
  }
  return vMinor === Number(minor) && vPatch >= Number(patch);
}

export function collectEntryTargets(pkg) {
  const targets = [];
  if (typeof pkg.main === 'string') targets.push(pkg.main);
  if (typeof pkg.bin === 'string') targets.push(pkg.bin);
  if (pkg.bin && typeof pkg.bin === 'object') targets.push(...Object.values(pkg.bin));
  const walk = (value) => {
    if (!value) return;
    if (typeof value === 'string') targets.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(pkg.exports);
  return [...new Set(targets.filter((target) => target.startsWith('.')))];
}

export function npmPackList(pkgDir) {
  const output = execFileSync('npm', withCache(['pack', '--dry-run', '--json']), {
    cwd: pkgDir,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const data = JSON.parse(output);
  return data[0].files.map((file) => file.path);
}

export function readLocalNpmrc() {
  return existsSync(NPMRC_PATH) ? readFileSync(NPMRC_PATH, 'utf8') : null;
}

export function hasAuthToken() {
  const content = readLocalNpmrc();
  if (!content) return false;
  return /\/\/registry\.npmjs\.org\/?:_authToken\s*=\s*npm_[A-Za-z0-9]+/.test(content);
}

export function npmWhoami() {
  try {
    return execFileSync('npm', withCache(['whoami', `--registry=${REGISTRY}`]), {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
  } catch {
    return null;
  }
}

export async function fetchRegistryInfo(name) {
  const url = `${REGISTRY}${name.replace('/', '%2f')}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    if (response.status === 404) return { reachable: true, published: false };
    if (!response.ok) return { reachable: false, error: `HTTP ${response.status}` };
    const doc = await response.json();
    return {
      reachable: true,
      published: true,
      versions: Object.keys(doc.versions || {}),
      distTags: doc['dist-tags'] || {},
    };
  } catch (error) {
    return { reachable: false, error: error.message };
  } finally {
    clearTimeout(timer);
  }
}

export function gitDirtyFiles() {
  try {
    return execFileSync('git', ['status', '--porcelain'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function runInherit(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  return result.status === 0;
}

export function formatFindings(findings) {
  const lines = [];
  for (const [level, label] of [
    ['errors', '错误'],
    ['warnings', '警告'],
    ['infos', '提示'],
  ]) {
    for (const item of findings[level]) lines.push(`${label}：${item}`);
  }
  return lines.join('\n');
}

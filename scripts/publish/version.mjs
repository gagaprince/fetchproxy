#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  REPO_ROOT,
  isValidSemver,
  listPackageDirs,
} from './lib.mjs';

const nextVersion = process.argv[2];
if (!nextVersion || !isValidSemver(nextVersion)) {
  console.error('用法：node scripts/publish/version.mjs <x.y.z>，例如 node scripts/publish/version.mjs 0.1.1');
  process.exit(1);
}

const dirs = listPackageDirs();
const changed = [];

function bumpManifest(manifestPath) {
  const original = readFileSync(manifestPath, 'utf8');
  let text = original.replace(/^(\s*"version"\s*:\s*")[^"]+(",?\s*)$/m, `$1${nextVersion}$2`);
  text = text.replace(
    /^(\s*"@fetch-tools\/[^"]+"\s*:\s*")[~^]?[\w.-]+(",?\s*)$/gm,
    (line, head, tail) => {
      const prefix = line.match(/"\s*:\s*"([~^])/)?.[1] ?? '';
      return `${head}${prefix}${nextVersion}${tail}`;
    },
  );
  if (text !== original) {
    writeFileSync(manifestPath, text);
    changed.push(manifestPath);
  }
}

for (const dir of dirs) {
  const manifestPath = join(dir, 'package.json');
  bumpManifest(manifestPath);
}

const rootPath = join(REPO_ROOT, 'package.json');
bumpManifest(rootPath);

console.log(`已同步版本到 ${nextVersion}：`);
for (const path of changed) console.log(`  - ${path.replace(`${REPO_ROOT}/`, '')}`);
console.log('\n后续步骤：');
console.log('  1. npm install          # 刷新 package-lock 中的 workspace 版本');
console.log('  2. npm run smoke        # 回归断言');
console.log('  3. npm run release:dry  # 打包演练');
console.log('  4. git commit 后执行 npm run release');
console.log('\n注意：examples/* 为 private，内部依赖使用 "*"，无需改版本；@fetch-tools 之外的依赖不会被改动。');

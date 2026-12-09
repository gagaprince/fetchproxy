#!/usr/bin/env node
import { readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { build } from 'esbuild';
import { PACKAGES_DIR, REPO_ROOT } from './publish/lib.mjs';

const CLIENT_TARGET = 'es2017';
const SERVER_TARGET = 'node14';

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else if (/\.(js|cjs|mjs)$/.test(entry)) files.push(full);
  }
  return files;
}

const specs = [
  { dir: 'shared', target: CLIENT_TARGET, format: 'esm' },
  { dir: 'core', target: CLIENT_TARGET, format: 'esm' },
  { dir: 'sdk-web', target: CLIENT_TARGET, format: 'esm' },
  { dir: 'sdk-weapp', target: CLIENT_TARGET, format: 'esm' },
  { dir: 'sdk-uniapp', target: CLIENT_TARGET, format: 'esm' },
  { dir: 'sdk-taro', target: CLIENT_TARGET, format: 'esm' },
  { dir: 'plugin-vite', target: CLIENT_TARGET, format: 'esm' },
  { dir: 'plugin-webpack', target: CLIENT_TARGET, format: 'cjs' },
  // 语法同样降到 es2017，保证所有发布产物不含 ?? / ?. 等 ES2020 语法；platform=node 保留运行时判断
  { dir: 'server', target: CLIENT_TARGET, format: 'esm', platform: 'node' },
];

for (const spec of specs) {
  const pkgDir = join(PACKAGES_DIR, spec.dir);
  const srcDir = join(pkgDir, 'src');
  const outDir = join(pkgDir, 'dist');
  rmSync(outDir, { recursive: true, force: true });
  const entryPoints = walk(srcDir);
  await build({
    entryPoints,
    outdir: outDir,
    outbase: srcDir,
    bundle: false,
    platform: spec.platform ?? 'neutral',
    target: spec.target,
    format: spec.format,
    sourcemap: false,
    logLevel: 'warning',
    // ESM 包保留 import.meta.url（Node >=14.8 原生支持），其余 ES2020 语法仍按 es2017 降级
    supported: spec.format === 'esm' ? { 'import-meta': true } : undefined,
  });
  if (spec.dir === 'plugin-webpack') {
    // 源码保持 .cjs 约定，构建后还原后缀；virtual-entry 维持 .js（webpack 按 ESM 语法消费）
    renameSync(join(outDir, 'index.js'), join(outDir, 'index.cjs'));
    renameSync(join(outDir, 'loader.js'), join(outDir, 'loader.cjs'));
  }
  console.log(`built ${spec.dir} -> dist/ (${entryPoints.length} files, target ${spec.target}, ${spec.format})`);
}

console.log(`\n构建完成，产物在各包 dist/ 下（相对 ${relative(process.cwd(), REPO_ROOT) || '.'}）`);

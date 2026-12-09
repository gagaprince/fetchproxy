#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import {
  NPMRC_PATH,
  REGISTRY,
  REPO_ROOT,
  fetchRegistryInfo,
  formatFindings,
  loadPublishablePackages,
  runInherit,
  topoSort,
  withCache,
} from './lib.mjs';
import { runPreflight } from './preflight.mjs';
import { join } from 'node:path';

function parseArgs(argv) {
  const flags = { dryRun: false, yes: false, otp: null, filter: null, tag: null };
  for (const arg of argv.slice(2)) {
    if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--yes') flags.yes = true;
    else if (arg.startsWith('--otp=')) flags.otp = arg.slice('--otp='.length);
    else if (arg.startsWith('--filter=')) flags.filter = arg.slice('--filter='.length);
    else if (arg.startsWith('--tag=')) flags.tag = arg.slice('--tag='.length);
    else {
      console.error(`未知参数：${arg}`);
      process.exit(1);
    }
  }
  return flags;
}

async function confirm(packages) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(
    `即将把 ${packages.length} 个包正式发布到 ${REGISTRY}：\n` +
      `${packages.map((item) => `  - ${item.pkg.name}@${item.pkg.version}`).join('\n')}\n确认发布？(y/N) `,
  );
  rl.close();
  return answer.trim().toLowerCase() === 'y';
}

const flags = parseArgs(process.argv);
console.log('先执行统一构建（esbuild 降级到 es2017 / node14）...');
if (!runInherit(process.execPath, [join(REPO_ROOT, 'scripts', 'build.mjs')], REPO_ROOT)) {
  console.error('构建失败，已中止发布');
  process.exit(1);
}
const findings = await runPreflight({ deployMode: !flags.dryRun });
console.log(formatFindings(findings));
console.log('');
if (findings.errors.length) {
  console.error('预检未通过，已中止发布');
  process.exit(1);
}

let { packages } = loadPublishablePackages();
if (flags.filter) {
  packages = packages.filter(({ pkg, dir }) => pkg.name === flags.filter || dir.endsWith(`/${flags.filter}`));
  if (!packages.length) {
    console.error(`--filter=${flags.filter} 没有匹配到任何包`);
    process.exit(1);
  }
  console.warn(`仅发布过滤后的包：${packages.map((item) => item.pkg.name).join(', ')}（请确认其内部依赖已发布）`);
}
const ordered = topoSort(packages);
console.log(`发布顺序：${ordered.map((item) => item.pkg.name).join(' -> ')}\n`);

if (!flags.dryRun && !flags.yes && !(await confirm(ordered))) {
  console.log('已取消');
  process.exit(0);
}

for (const { dir, pkg } of ordered) {
  console.log(`\n=== ${flags.dryRun ? '演练发布' : '发布'} ${pkg.name}@${pkg.version} ===`);
  const args = ['publish', '--access', 'public', `--registry=${REGISTRY}`];
  if (flags.dryRun) args.push('--dry-run');
  if (flags.otp) args.push(`--otp=${flags.otp}`);
  if (flags.tag) args.push(`--tag=${flags.tag}`);
  if (existsSync(NPMRC_PATH)) args.push(`--userconfig=${NPMRC_PATH}`);
  if (!runInherit('npm', withCache(args), dir)) {
    console.error(`发布中断：${pkg.name} 失败，后续包未发布。修复后可带 --filter=${pkg.name} 续发`);
    process.exit(1);
  }
}

if (!flags.dryRun) {
  console.log('\n发布后校验：');
  for (const { pkg } of ordered) {
    const info = await fetchRegistryInfo(pkg.name);
    if (info.reachable && info.versions?.includes(pkg.version)) {
      console.log(`  OK  ${pkg.name}@${pkg.version} -> https://www.npmjs.com/package/${pkg.name}`);
    } else {
      console.warn(`  待确认 ${pkg.name}@${pkg.version}（registry 暂未查询到，可能有延迟）`);
    }
  }
}
console.log('\n全部完成');

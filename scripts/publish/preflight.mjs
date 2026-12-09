#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  SCOPE,
  NPMRC_PATH,
  collectEntryTargets,
  fetchRegistryInfo,
  formatFindings,
  gitDirtyFiles,
  hasAuthToken,
  internalDependencyNames,
  isValidSemver,
  loadPublishablePackages,
  npmPackList,
  npmWhoami,
  rangeIncludes,
  readLocalNpmrc,
} from './lib.mjs';

const FORBIDDEN_IN_TARBALL = [
  /(^|\/)\.npmrc$/,
  /(^|\/)\.fetch-tools\//,
  /(^|\/)\.fetchproxy\//,
  /(^|\/)node_modules\//,
  /\.db(-shm|-wal)?$/,
  /\.log$/,
  /(^|\/)\.DS_Store$/,
];

export async function runPreflight({ deployMode = false } = {}) {
  const findings = { errors: [], warnings: [], infos: [] };
  const { packages, skipped } = loadPublishablePackages();

  if (skipped.length) findings.infos.push(`已跳过 private 包：${skipped.join(', ')}`);

  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) findings.errors.push(`Node 版本需 >=20，当前为 ${process.versions.node}`);

  const nameToVersion = new Map(packages.map(({ pkg }) => [pkg.name, pkg.version]));

  for (const { dir, pkg } of packages) {
    const label = pkg.name || dir;
    if (!pkg.name?.startsWith(`${SCOPE}/`)) {
      findings.errors.push(`${label} 名称未使用 ${SCOPE} scope`);
    }
    if (!isValidSemver(pkg.version || '')) {
      findings.errors.push(`${label} version 非法：${pkg.version}`);
    }
    if (pkg.publishConfig?.access !== 'public') {
      findings.errors.push(`${label} 缺少 publishConfig.access=public，scoped 包默认私有会发布失败`);
    }
    if (!Array.isArray(pkg.files) || pkg.files.length === 0) {
      findings.warnings.push(`${label} 未配置 files 白名单，打包内容可能失控`);
    }
    for (const target of collectEntryTargets(pkg)) {
      if (!existsSync(join(dir, target))) {
        findings.errors.push(`${label} 入口文件不存在：${target}（先在仓库根目录执行 npm run build 生成 dist）`);
      }
    }
    if (pkg.name === `${SCOPE}/fetchproxy-server` && !existsSync(join(dir, 'public'))) {
      findings.errors.push(`${label} 缺少 public 看板静态资源目录`);
    }
    for (const depName of internalDependencyNames(pkg)) {
      const depVersion = nameToVersion.get(depName);
      const range = pkg.dependencies?.[depName] || pkg.optionalDependencies?.[depName] || pkg.peerDependencies?.[depName];
      if (!depVersion) {
        findings.errors.push(`${label} 依赖了 workspace 之外或不存在的内部包：${depName}`);
        continue;
      }
      const included = rangeIncludes(range, depVersion);
      if (included === false) {
        findings.errors.push(`${label} 对 ${depName} 的范围 ${range} 不覆盖当前版本 ${depVersion}`);
      } else if (included === null) {
        findings.warnings.push(`${label} 对 ${depName} 的范围 ${range} 无法自动校验，请人工确认`);
      }
    }
    if (!existsSync(join(dir, 'README.md'))) {
      findings.warnings.push(`${label} 没有包级 README，npm 页面将无说明文档`);
    }
    try {
      const packed = npmPackList(dir);
      const leaked = packed.filter((path) => FORBIDDEN_IN_TARBALL.some((pattern) => pattern.test(path)));
      if (leaked.length) findings.errors.push(`${label} tarball 混入禁止发布的文件：${leaked.join(', ')}`);
      findings.infos.push(`${label} 打包 ${packed.length} 个文件`);
    } catch (error) {
      findings.errors.push(`${label} npm pack 失败：${error.message.split('\n')[0]}`);
    }
  }

  const dirty = gitDirtyFiles();
  if (dirty.length) {
    findings.warnings.push(`工作区有 ${dirty.length} 个未提交改动，建议发版前先提交（git status 查看）`);
  }

  if (deployMode) {
    const npmrc = readLocalNpmrc();
    if (!npmrc) {
      findings.errors.push(`缺少项目根目录 .npmrc（可由 .npmrc.example 复制并填入 Access Token），详见 docs/07-publish.md`);
    } else if (!hasAuthToken()) {
      findings.errors.push(`.npmrc 中未找到 registry.npmjs.org 的有效 _authToken（npm_ 开头）`);
    } else {
      const user = npmWhoami();
      if (!user) {
        findings.errors.push('npm whoami 失败：Token 无效、过期或网络不可达');
      } else {
        findings.infos.push(`npm 认证账号：${user}`);
      }
    }

    for (const { pkg } of packages) {
      const info = await fetchRegistryInfo(pkg.name);
      if (!info.reachable) {
        findings.warnings.push(`无法访问 registry 确认 ${pkg.name} 版本占用（${info.error}），发布时若冲突会报错`);
      } else if (info.published && info.versions.includes(pkg.version)) {
        findings.errors.push(`${pkg.name}@${pkg.version} 已存在于 registry，npm 不允许覆盖，请先用 release:version 升版本`);
      } else if (info.published) {
        findings.infos.push(`${pkg.name} 已发布，本次新增版本 ${pkg.version}`);
      } else {
        findings.infos.push(`${pkg.name} 尚未发布，将走首次发布`);
      }
    }
  } else {
    findings.infos.push(`演练模式未校验认证与 registry 状态；真实发布前会强制校验（.npmrc 路径：${NPMRC_PATH}）`);
  }

  return findings;
}

const deployMode = !process.argv.includes('--dry-run');
const findings = await runPreflight({ deployMode });
console.log(formatFindings(findings));
console.log('');
if (findings.errors.length) {
  console.error(`预检未通过：${findings.errors.length} 个错误，${findings.warnings.length} 个警告`);
  process.exit(1);
}
console.log(`预检通过（${findings.warnings.length} 个警告，${findings.infos.length} 条提示）`);

---
name: npm-publish
description: 发布本仓库 @fetch-tools monorepo 的 npm 包（预检、打包演练、拓扑顺序发布、统一升版）。当用户要求发布 npm 包、发版、dry-run、检查发布配置或同步包版本时使用。
---

# npm 发布（fetch-tools monorepo）

本仓库是 npm workspaces monorepo，`packages/*` 下 9 个 `@fetch-tools/*` 包需要发布，根包与 `examples/*` 为 private 不发布。发布逻辑由仓库内零依赖脚本编排，不要手工逐包 `npm publish`。

## 认证模型（重要）

- npm 已废弃账号密码登录，**不存在用用户名/密码发版的通道**，必须使用 npmjs.com 后台生成的 Access Token。
- Token 只允许放在仓库根目录 `.npmrc`（已在 `.gitignore`），格式见 `.npmrc.example`；详细申请步骤读 `references/auth-setup.md`。
- 永远不要打印、回显、提交 Token，不要把 Token 写进任何包内文件或文档；发现泄露立即让用户去 npmjs.com 吊销重建。
- 账号 `gagaprince` 必须是 `fetch-tools` org 的成员且具备发布权限，否则 registry 返回 403。

## 命令

全部在仓库根目录执行：

| 场景 | 命令 |
| --- | --- |
| 发布前结构预检（不需 Token/网络） | `npm run release:check -- --dry-run` |
| 真实发布前完整预检（校验 Token、registry 版本占用） | `npm run release:check` |
| 打包演练（9 个包按拓扑顺序 `npm publish --dry-run`，不写 registry） | `npm run release:dry` |
| 正式发布（预检通过后交互确认，按拓扑顺序发布并回查） | `npm run release` |
| 跳过确认（CI 场景） | `npm run release -- --yes` |
| 2FA OTP（仅 Publish 类型 Token 需要，Automation Token 不需要） | `npm run release -- --otp=123456` |
| 只重发单个包（前序包已发布时用于失败续发） | `npm run release -- --filter=@fetch-tools/fetchproxy-server` |
| 9 个包统一升版并同步内部依赖范围 | `npm run release:version -- 0.1.1` |
| 预发布（beta/stage，不影响 latest） | 先 `npm run release:version -- 0.2.0-beta.0`，再 `npm run release -- --yes --tag=beta` |

预发布版本号必须带 semver 预发布标识（如 `0.2.0-beta.0`），发布命令显式带 `--tag=beta`；验证方用 `npm install <包名>@beta` 安装。验证通过后再发不带标识的正式版，走默认 `latest`。

## 工作约束

- 发布顺序由 `scripts/publish/publish.mjs` 按内部依赖拓扑自动计算（被依赖者先发），不要人为改顺序。
- 发布脚本会先自动执行 `scripts/build.mjs`（esbuild → 各包 `dist/`，语法基线 ES2017）；tarball 只含 `dist`，改了 `src` 后无需手工构建但要跑 `npm run smoke`（含 dist 端到端用例）。
- 预检有 error 时必须先修复再发布；warning 需向用户说明后由用户决定是否继续。
- 同一个版本号不能二次发布（`EPUBLISHCONFLICT`/403），修复内容后先走 `release:version` 升版。
- 升版脚本只改 `packages/*` 与根 `package.json`；改完必须 `npm install` 刷新 lockfile、`npm run smoke` 回归，再提交。
- 发布与 registry 查询需要外网，沙盒内网络受限时按审批流程申请放行；`release:dry` 与结构预检不写 registry，可反复执行。
- 发布失败时脚本会停在失败包，已发布的包无需处理，修复后用 `--filter=<失败包名>` 续发，不要重发已成功的版本。

## 发布完成的判据

脚本结尾会逐个回查 registry，出现每个包的 `https://www.npmjs.com/package/<name>` OK 行才算成功；随后提示用户用 `npm view @fetch-tools/fetchproxy-server versions` 或干净目录 `npx @fetch-tools/fetchproxy-server start` 验证安装链路。完整说明见 `docs/07-publish.md`。

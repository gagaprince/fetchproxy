# 07 · npm 发布手册

本文说明 FetchTools monorepo 的 npm 认证、预检、演练、升版与正式发布流程。发布逻辑由仓库内零依赖脚本（`scripts/publish/`）编排，配套项目级 skill `.codex/skills/npm-publish`，不需要安装任何第三方发布工具。

## 1. 可发布包清单

共 9 个 scoped 包，全部归属 `@fetch-tools`（npm org，账号 `gagaprince` 维护）：

| 包名 | 类型 | 内容 |
| --- | --- | --- |
| `@fetch-tools/fetchproxy-shared` | 基础库 | 协议常量、信封编解码、通配符 |
| `@fetch-tools/fetchproxy-core` | 基础库 | 统一拦截层 |
| `@fetch-tools/fetchproxy-sdk-web` | SDK | 浏览器 fetch/XHR 拦截 + 悬浮球 |
| `@fetch-tools/fetchproxy-sdk-weapp` | SDK | 微信小程序 `wx.request` 拦截 |
| `@fetch-tools/fetchproxy-sdk-uniapp` | SDK | UniApp `uni.request` 拦截 |
| `@fetch-tools/fetchproxy-sdk-taro` | SDK | Taro `Taro.request` 拦截 |
| `@fetch-tools/fetchproxy-plugin-vite` | 构建插件 | Vite dev 注入 |
| `@fetch-tools/fetchproxy-plugin-webpack` | 构建插件 | Webpack 5 dev 注入 |
| `@fetch-tools/fetchproxy-server` | 服务端 | 平台服务 + 看板，提供 `fetch-tools` CLI |

根包 `fetch-tools-monorepo` 与 `examples/web-demo` 为 `private`，不会发布。

## 2. 认证：为什么是 Token 而不是账号密码

npm CLI 已移除用户名/密码登录，registry 发布接口只接受 Access Token，所以即使提供账号密码也无法直接发版。一次性配置如下：

1. 登录 https://www.npmjs.com（账号 `gagaprince`）。
2. 头像 → **Access Tokens** → **Generate New Token**。
3. 类型选择：
   - **Automation（推荐）**：绕过 2FA，适合脚本自动发布；
   - **Publish**：发布时需额外传动态 OTP（`--otp=123456`）；
   - **Granular**：需勾选 `fetch-tools` org 的 Read and write 权限。
4. 复制生成的 Token（只展示一次，`npm_` 开头）。
5. 在仓库根目录创建 `.npmrc`（可由模板复制）：

```bash
cp .npmrc.example .npmrc
```

填入：

```ini
//registry.npmjs.org/:_authToken=npm_你的真实token
@fetch-tools:registry=https://registry.npmjs.org/
```

`.npmrc` 已加入 `.gitignore`，不会被提交。验证：

```bash
npm whoami --registry=https://registry.npmjs.org/
# 输出 gagaprince 即成功
```

前置条件：`gagaprince` 必须是 `fetch-tools` org 成员且有发布权限（org → Members 查看角色）。

## 3. 发布命令

全部在仓库根目录执行，Node.js >= 20。

| 命令 | 作用 | 是否需要 Token / 外网 |
| --- | --- | --- |
| `npm run release:check -- --dry-run` | 结构预检：包元数据、入口文件、内部依赖对齐、tarball 文件清单 | 否 |
| `npm run release:check` | 完整预检：额外校验 Token、`npm whoami`、registry 版本占用 | 是 |
| `npm run release:dry` | 9 个包按拓扑顺序 `npm publish --dry-run` 演练，不写 registry | 否 |
| `npm run release` | 正式发布，预检通过后交互确认，逐个发布并回查 registry | 是 |
| `npm run release -- --yes` | 跳过确认（CI 场景） | 是 |
| `npm run release -- --otp=123456` | Publish 类型 Token 带 2FA 验证码 | 是 |
| `npm run release -- --filter=<包名>` | 只发布单个包，用于失败后续发 | 是 |
| `npm run release:version -- 0.1.1` | 9 个包统一升版，并同步内部 `^` 依赖范围 | 否 |
| `npm run release -- --yes --tag=beta` | 发布预发布版本，只挂 `beta` dist-tag，不影响 `latest` | 是 |
| `npm run build` | esbuild 把各包 `src/` 转译到 `dist/`（客户端包 es2017、server 同语法基线），`release:dry`/`release` 会自动先构建 | 否 |

发布顺序由脚本根据包间依赖自动拓扑排序（被依赖者先发；当前结果为 `shared → core → server → 四个 SDK → 两个插件`，server 因仅依赖 shared 会提前），无需人工记忆。

## 4. 标准发版流程

```bash
# 1. 统一升版（示例 0.1.0 -> 0.1.1）
npm run release:version -- 0.1.1

# 2. 刷新 lockfile 并回归
npm install
npm run smoke

# 3. 打包演练
npm run release:dry

# 4. 提交版本变更
git add -A && git commit -m "chore: release v0.1.1"

# 5. 正式发布（交互确认 y）
npm run release
```

发布成功后脚本会逐个回查 registry 并打印每个包的 npmjs 链接。

发布产物说明：npm 包只发布 `dist/`（server 额外含 `bin`、`public`），不发布 `src/`；`dist` 语法基线为 ES2017，已转译掉 `??`、`?.`、数字分隔符等 ES2020+ 语法，保证老版本构建工具与小程序开发者工具可直接解析。

## 5. 预检覆盖项

- 所有包名使用 `@fetch-tools` scope、非 private、`publishConfig.access=public`；
- `main`/`exports`/`bin` 指向的文件真实存在，server 包含 `public` 静态资源；
- 内部依赖范围覆盖当前 workspace 版本，避免发布后安装不到兼容版本；
- `npm pack --dry-run --json` 检查 tarball，禁止混入 `.npmrc`、`.fetch-tools/`、数据库、日志、`node_modules` 等；
- 真实发布模式下校验 Token、登录账号、registry 中版本是否已被占用。

## 6. 发布后如何使用

### 5.1 预发布（beta / stage）流程

正式版之前先发 beta 包验证，预发布版本不会成为 `latest`，普通 `npm install` 拉不到，只有显式指定版本或 dist-tag 才会安装：

```bash
# 1. 统一升到预发布版本号（semver 预发布标识）
npm run release:version -- 0.2.0-beta.0
npm install
npm run smoke

# 2. 演练后带 beta tag 发布
npm run release:dry
npm run release -- --yes --tag=beta

# 3. 验证方安装方式（任选其一）
npm view @fetch-tools/fetchproxy-server dist-tags
npm install @fetch-tools/fetchproxy-server@beta
npx @fetch-tools/fetchproxy-server@beta start --port 8200
```

验证通过后发正式版：`npm run release:version -- 0.2.0` → `npm install` → `npm run smoke` → `npm run release`（默认挂 `latest`）。同一版本号发布过 beta 后仍可发布同号正式版，二者 dist-tag 不同、内容按发布时的 tarball 为准，建议正式版使用新补丁号避免混淆。

平台服务端：

```bash
npm install -g @fetch-tools/fetchproxy-server
fetch-tools start --port 8200

# 或免安装
npx @fetch-tools/fetchproxy-server start --port 8200
```

业务工程安装 SDK：

```bash
npm install @fetch-tools/fetchproxy-sdk-web
npm install -D @fetch-tools/fetchproxy-plugin-vite
```

验证安装链路：

```bash
npm view @fetch-tools/fetchproxy-server versions
```

## 7. 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| `401 Unauthorized` | Token 无效/过期，重建 `.npmrc` 后用 `npm whoami` 验证 |
| `403 Forbidden` | 账号无 org 发布权限，或该版本已存在；已存在版本不能覆盖，走升版流程 |
| `EPUBLISHCONFLICT` | 同版本号重复发布，执行 `npm run release:version -- <新版本>` |
| `needs an OTP` | 使用了 Publish 类型 Token，发布命令补 `--otp=验证码`，或换 Automation Token |
| 中途某个包失败 | 脚本停在失败包，已成功的包无需处理；修复后 `npm run release -- --filter=<失败包名>` 续发 |
| registry 查询超时 | 网络问题，不影响本地演练；真实发布前确认能访问 registry.npmjs.org |

## 8. 安全注意

- `.npmrc` 等同发布密码，禁止提交、贴聊天/截图/日志；
- Token 只放仓库根目录，禁止在 `packages/*` 内新建 `.npmrc`（会被打进 tarball，预检会直接拦截）；
- 怀疑泄露立即在 npmjs.com 吊销 Token 并重新生成；
- 本工具仅限开发/测试环境，发布流程同样不要接入生产 CI 的公共日志。

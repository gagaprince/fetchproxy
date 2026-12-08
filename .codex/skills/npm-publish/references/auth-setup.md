# npm Access Token 申请与配置

## 为什么不能用账号密码

npm CLI 自 v9 起移除了用户名/密码登录方式（`npm login` 现在只走浏览器 OAuth 或 Token），registry 的 `PUT` 发布接口也只接受 Bearer Token。因此发布所需的最小凭证是一个 Access Token，账号密码无法直接用于本流程，也不要把密码写进任何文件。

## 申请 Token（账号 gagaprince）

1. 浏览器登录 https://www.npmjs.com （使用 gagaprince）。
2. 右上角头像 → **Access Tokens** → **Generate New Token**。
3. 推荐选择 **Automation** 类型：
   - 可绕过账号 2FA，适合脚本/skill 自动发布；
   - 若选择 **Publish** 类型，发布时需要额外传 `--otp=<动态验证码>`。
   - 也可以选 Granular Access Token，权限给 Read and write，并在 Organizations 里勾选 `fetch-tools`。
4. 生成后立即复制 Token（只展示一次，形如 `npm_xxxxxxxxxxxxxxxx`）。
5. 确认 gagaprince 在 `fetch-tools` org 中角色为 Owner/Admin 或具备 publish 权限（org 页面 → Members 查看）。

## 配置到本项目

```bash
cp .npmrc.example .npmrc
# 编辑 .npmrc，把 npm_替换为你的token 换成真实 Token
```

`.npmrc` 已在 `.gitignore` 中，不会进入提交。验证：

```bash
npm whoami --registry=https://registry.npmjs.org/
# 输出 gagaprince 即配置成功
```

## 安全规则

- Token 等同于发布密码，不要贴进聊天、截图、日志、文档或 issue。
- 只能存仓库根目录 `.npmrc`；禁止在 `packages/*` 内创建 `.npmrc`（会被打进 tarball）。
- 怀疑泄露时，立刻在 npmjs.com Access Tokens 页面 **Delete/Revoke** 并重新生成。
- 离职或换机后清理本机 `.npmrc`。

## 常见认证报错

| 报错 | 原因与处理 |
| --- | --- |
| `401 Unauthorized` | Token 无效/过期/填错；重新检查 `.npmrc` 与 `npm whoami` |
| `403 Forbidden` | 账号不在 `fetch-tools` org 或无发布权限；或包版本已存在（需升版） |
| `needs an OTP` | 使用了 Publish 类型 Token 且账号开启 2FA，发布时加 `--otp=验证码` |
| `npm whoami` 卡住 | 网络无法访问 registry.npmjs.org，检查代理/公司网络后重试 |

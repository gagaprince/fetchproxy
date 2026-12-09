# FetchTools · 应用层抓包调试平台

面向开发 / 测试环境的抓包效率工具。SDK 在**应用层**拦截业务请求并转发到平台，由平台代为请求真实服务、完整记录请求与响应，天然不需要在手机上安装或信任任何证书，换设备零初始化。

> 状态：M1 已落地（注册审批 + HTTP 透传 + Mock + 看板），仅支持 HTTP/HTTPS，不支持 WebSocket。

## 为什么不是 Charles

| 痛点（Charles 类代理） | FetchTools 的做法 |
| --- | --- |
| 手机必须安装并信任 CA 证书 | 应用层拦截改写目标地址，无 TLS 中间人，零证书 |
| Android 7+ 默认不信任用户证书 | 不依赖系统证书体系 |
| 换设备重做代理 / 证书初始化 | 平台启动一次，设备扫码或录入地址注册即可 |
| 共享与区分设备麻烦 | 每台设备独立 `deviceId`，看板按设备归类、审批、删除 |

## 工作原理

```
业务代码 → SDK 拦截 fetch/XHR/OkHttp/URLSession
        → 信封请求（内网 HTTP，携带 X-Fp-Device-* 头）
        → FetchTools 平台：设备校验 → Mock 匹配 → 转发真实目标 → 记录会话
        → 响应原样回传 SDK → 业务无感知
```

平台不可用时 SDK 默认自动降级直连，不阻塞开发。完整协议见 [docs/02-protocol.md](./docs/02-protocol.md)。

## 仓库结构

```
packages/
├── shared/          协议常量、信封编解码、通配符等跨端契约（@fetch-tools/fetchproxy-shared）
├── core/            统一拦截层：注册/心跳/信封/转发兜底，各端 SDK 共用（@fetch-tools/fetchproxy-core）
├── server/          平台服务端 + 内置看板，npm 包 @fetch-tools/fetchproxy-server（CLI 命令 fetch-tools）
├── sdk-web/         Web SDK：fetch/XHR 拦截 + 悬浮球配置面板（@fetch-tools/fetchproxy-sdk-web）
├── sdk-weapp/       微信小程序 SDK：wx.request 拦截（@fetch-tools/fetchproxy-sdk-weapp）
├── sdk-uniapp/      UniApp SDK：uni.request 拦截（@fetch-tools/fetchproxy-sdk-uniapp）
├── sdk-taro/        Taro SDK：Taro.request 拦截（@fetch-tools/fetchproxy-sdk-taro）
├── plugin-vite/     Vite 插件，开发模式自动注入 Web SDK（@fetch-tools/fetchproxy-plugin-vite）
└── plugin-webpack/  Webpack 5 插件，开发模式自动注入 Web SDK（@fetch-tools/fetchproxy-plugin-webpack）
examples/web-demo/   前端接入示例
scripts/             服务端与 SDK 两套冒烟测试（npm run smoke）
docs/                技术设计文档 01~05、使用文档 06、发布手册 07
```

## 快速开始

### 1. 安装与启动平台

要求 Node.js >= 14.17.0（推荐 18 / 20 / 22 LTS）。

```bash
npm install
# npm install 会自动构建 dist；手工重建执行 npm run build（产物语法基线 ES2017，不含 ?? / ?. 等新语法）
npm start -- --port 8200
# 等价于 node packages/server/bin/fetch-tools.js start --port 8200
```

启动后打开看板 `http://localhost:8200`：

- **注册中心**：查看长期注册码与二维码，审批手动注册的设备；
- **设备管理**：改名、禁用、单删、批量删除、一键清空；
- **Mock 管理**：新建 / 启停 / 编辑规则，支持全局、按 App、按设备三种范围；
- **实时会话**：按设备 / 方法 / 状态 / 关键字过滤，查看完整请求响应。

设备、注册码、Mock 规则持久化在 `.fetch-tools/`（SQLite，原生模块不可用时自动降级 JSON 文件）；会话只存内存环形缓冲，重启清空。

### 2. 跑 Web 示例

```bash
npm run dev --workspace=web-demo
```

浏览器打开 `http://localhost:5280`（示例固定端口，避免与其他 Vite 工程冲突）：

1. 右下角悬浮球 → 填入平台地址 `localhost:8200` → 连接并注册（设备进入待审批）；
2. 在看板「注册中心」审批该设备；
3. 点击页面上的 fetch / XHR 按钮，在「实时会话」查看抓包结果；
4. 在「Mock 管理」新建一条 `**/jsonplaceholder.typicode.com/**` 规则，再次请求即可命中 Mock。

### 3. 业务工程接入

```ts
import { createFetchTools } from '@fetch-tools/fetchproxy-sdk-web';

const fp = createFetchTools({
  platform: 'http://192.168.1.20:8200',
  app: { name: 'my-h5', platform: 'web' },
  include: ['**/api/**'],
});
fp.install();
```

或使用 Vite 插件（仅 dev 模式生效，生产构建零残留）：

```ts
import { fetchTools } from '@fetch-tools/fetchproxy-plugin-vite';

export default {
  plugins: [fetchTools({ platform: 'http://192.168.1.20:8200', app: { name: 'my-h5', platform: 'web' } })],
};
```

## 冒烟测试

```bash
npm run smoke
```

覆盖服务端 27 项（注册审批、透传、缓存/编码头清洗、Mock 互斥、设备管理、SPA 回退）与 SDK 22 项（统一拦截层、回调式/Promise 式 hook、兜底重发、webpack 插件注入、纯 JS base64 往返），共 49 项断言。

## 主要 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| ANY | `/proxy/*` | SDK 信封转发入口（通配路径，含目标 host 与原始 path） |
| ANY | `/capture/v1/relay` | 历史转发入口，兼容旧版 SDK |
| POST | `/api/devices/register` | 设备注册（带注册码 active，不带 pending） |
| POST | `/api/devices/heartbeat` | 心跳与配置下发 |
| GET/POST | `/api/devices/register-code` | 查看 / 重新生成长期注册码 |
| GET/PATCH/DELETE | `/api/devices[/:id]` | 设备查询、审批、禁用、删除 |
| POST | `/api/devices/batch-delete`、`/clear` | 批量删除 / 一键清空 |
| CRUD | `/api/mock-rules` | Mock 规则管理与启停 |
| GET | `/api/sessions[/:rid]` | 内存会话查询与详情 |

## npm 包清单与发布

共 9 个可发布包（根包 `fetch-tools-monorepo` 与示例 `web-demo` 为 private，不发布）：

| npm 包名 | 类型 | 说明 |
| --- | --- | --- |
| `@fetch-tools/fetchproxy-shared` | 基础库 | 协议常量、信封编解码、通配符 |
| `@fetch-tools/fetchproxy-core` | 基础库 | 统一拦截层，各端 SDK 共用 |
| `@fetch-tools/fetchproxy-server` | 服务端 | 平台服务 + 看板，安装后提供 `fetch-tools` CLI |
| `@fetch-tools/fetchproxy-sdk-web` | SDK | 浏览器 fetch/XHR 拦截 + 悬浮球 |
| `@fetch-tools/fetchproxy-sdk-weapp` | SDK | 微信小程序 `wx.request` 拦截 |
| `@fetch-tools/fetchproxy-sdk-uniapp` | SDK | UniApp `uni.request` 拦截 |
| `@fetch-tools/fetchproxy-sdk-taro` | SDK | Taro `Taro.request` 拦截 |
| `@fetch-tools/fetchproxy-plugin-vite` | 构建插件 | Vite dev 模式自动注入 Web SDK |
| `@fetch-tools/fetchproxy-plugin-webpack` | 构建插件 | Webpack 5 dev 模式自动注入 Web SDK |

发布要点：

- 均为 scoped 包，每个包已配置 `publishConfig.access=public`，也可发布时显式加 `--access public`；
- 包间依赖范围随版本脚本统一同步，发布脚本按依赖拓扑自动排序（被依赖者先发）；
- 每个包配置了 `files` 白名单，tarball 只含构建产物 `dist` 与 README（server 额外含 `bin`、`public`），并通过 esbuild 将语法基线降到 ES2017，兼容 Node >= 14.17.0 与老版本构建工具；
- 本地预检：`npm run release:check -- --dry-run` 检查元数据与打包内容，`npm run smoke` 跑全部断言与 dist 端到端校验。

```bash
# 一次性配置：npmjs.com 生成 Automation Access Token，复制 .npmrc.example 为 .npmrc 并填入
cp .npmrc.example .npmrc

# 标准发版流程（完整说明见 docs/07-publish.md）
npm run release:version -- 0.1.1   # 9 个包统一升版并同步内部依赖范围
npm install && npm run smoke       # 刷新 lockfile 并回归
npm run release:dry                # 打包演练，不写 registry
npm run release                    # 预检 + 交互确认 + 拓扑发布 + 回查
```

发布后服务端用法：

```bash
npm i -g @fetch-tools/fetchproxy-server   # 或 npx @fetch-tools/fetchproxy-server start --port 8200
fetch-tools start --port 8200
```

## 技术文档

- [docs/README.md](./docs/README.md) 文档索引与评审顺序
- [docs/01-overview.md](./docs/01-overview.md) 总体架构、拓扑、概念
- [docs/02-protocol.md](./docs/02-protocol.md) Proto v1 通信协议
- [docs/03-server.md](./docs/03-server.md) 服务端、存储分层、Mock 引擎、看板
- [docs/04-sdks.md](./docs/04-sdks.md) 各端 SDK 设计
- [docs/05-roadmap.md](./docs/05-roadmap.md) 已确认决策、里程碑、风险
- [docs/06-usage.md](./docs/06-usage.md) 使用手册：平台启动、四端 SDK 接入、看板与 Mock 操作、故障排查
- [docs/07-publish.md](./docs/07-publish.md) npm 发布手册：Token 配置、预检/演练/升版/发布、报错排查

## 当前边界（M1）

- 仅 HTTP/HTTPS，不抓 WebSocket；响应体当前为缓冲转发，SSE / 流式优化在 M2；
- 管理 API v1 不鉴权，默认内网监听，请勿暴露公网；
- 浏览器 forbidden 头（Cookie 等）纯注入模式无法携带，Cookie 鉴权场景走 M2 的 devServer proxy 模式；
- Android / iOS SDK 在 M3 交付。

**仅限开发 / 测试环境使用，禁止接入生产流量。**

## 开源协议

[MIT](./LICENSE)
*仅限开发 / 测试环境使用，禁止接入生产流量。**

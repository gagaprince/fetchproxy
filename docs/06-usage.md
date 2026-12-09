# 06 · 使用文档（FetchTools 操作手册）

> 面向实际使用方（前端 / 客户端开发、测试）的操作手册，只讲怎么装、怎么启动、怎么接入、怎么用。架构与协议设计请看 `01` ~ `05` 号文档。
>
> 适用范围：**仅限开发 / 测试环境**；当前只支持 HTTP/HTTPS，不支持 WebSocket。

## 1. 环境要求

| 项 | 要求 |
| --- | --- |
| Node.js | ≥ 14.17.0（推荐 18 / 20 / 22 LTS，开发机实测 Node 22 可用） |
| 网络 | 设备与运行平台的电脑在同一局域网（单机调试用 localhost 即可） |
| 浏览器 | 任意现代浏览器（Chrome / Edge / Safari） |
| 小程序 | 微信开发者工具 / HBuilderX / Taro 任意一套，开发版或模拟器调试 |
| 证书 | **不需要安装任何证书**，也不需要配置系统代理 |

## 2. 启动平台服务

### 2.1 源码方式（当前仓库）

```bash
cd fetch-tools   # 即仓库根目录，按你本地克隆的目录名为准
npm install        # 首次运行需要；如遇全局 npm 缓存权限问题，加 --cache ./.npm-cache
                   # install 会自动执行 prepare 构建各包 dist；手工重建跑 npm run build
npm start -- --port 8200
```

> 发布到 npm 的包只包含 esbuild 构建后的 `dist/`，语法基线为 ES2017（`??`、`?.`、数字分隔符等 ES2020+ 语法已全部转译），老版本构建工具（webpack4/acorn）与小程序开发者工具可直接解析；仓库 `src/` 是开发源码，不随包发布。

启动成功后终端会打印：

```
FetchTools 抓包平台已启动（仅限开发 / 测试环境使用）
  本机看板:  http://localhost:8200
  局域网:    http://192.168.1.23:8200
  监听:      0.0.0.0:8200
  数据目录:  /.../fetch-tools/.fetch-tools
```

- 本机打开 `http://localhost:8200` 进入看板；
- 手机 / 其他电脑用「局域网」那一行的地址访问；
- 停止服务：在该终端按 `Ctrl+C`，会立即退出。

### 2.2 启动参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `--port` | `8200` | 监听端口 |
| `--host` | `0.0.0.0` | 监听地址，只想本机访问可设 `127.0.0.1` |
| `--config` | 无 | 配置文件路径（见 2.3） |
| `--data-dir` | `./.fetch-tools` | 持久化数据目录（设备、注册码、Mock 规则） |

示例：

```bash
npm start -- --port 9000 --host 0.0.0.0 --data-dir ./.fetch-tools
```

### 2.3 配置文件（可选）

通过 `--config` 指定，支持 `.js` / `.json`：

```js
// fetch-tools.config.js
export default {
  port: 8200,
  host: '0.0.0.0',
  dataDir: '.fetch-tools',
  session: { maxSessions: 5000, maxBodySize: 1048576 },
  registration: { manualRegister: true }, // false = 只允许扫码/注册码入网
  defaults: {
    targetAllowlist: [],                  // 配置后只允许转发到匹配域名，如 ['*.example.com']
    targetBlocklist: [],
    rateLimitPerMinute: 600,
    timeoutMs: 30000,
  },
  maskRules: {
    fields: ['password', 'token', 'authorization', 'secret', 'idCard', 'bankCard'],
    regexes: [],
  },
};
```

```bash
npm start -- --config ./fetch-tools.config.js
```

> 配置文件就是一个普通 ESM 模块，直接 `export default` 配置对象即可；`.json` 文件直接写同结构对象。

### 2.4 数据存在哪里

| 数据 | 存储位置 | 重启后 |
| --- | --- | --- |
| 设备、注册码、Mock 规则 | `.fetch-tools/` 下 SQLite（装不上原生模块时自动降级 JSON 文件） | 保留 |
| 抓包会话 | 内存环形缓冲（默认最多 5000 条） | 清空 |

### 2.5 用内置示例快速验证（可选）

仓库自带一个 Vite 示例工程 `examples/web-demo`，平台启动后另开一个终端执行：

```bash
# 在仓库根目录
npm run dev --workspace=web-demo
```

- 示例固定监听 `5280` 端口（`--strictPort`），浏览器打开 `http://localhost:5280`；
- 示例已通过 Vite 插件接入 SDK，平台地址指向 `http://localhost:8200`，页面右下角会出现悬浮球；
- 首次注册为 `pending`，在看板「注册中心」审批通过后，点击页面上的 GET / POST 按钮即可在「实时会话」看到抓包记录。

## 3. 设备注册与审批

平台按**设备**区分流量。设备有三种状态：

| 状态 | 含义 | 能否转发 |
| --- | --- | --- |
| `pending` | 手动注册，等待审批 | 不能，请求会被拒绝（SDK 自动直连兜底） |
| `active` | 已激活（扫码注册或看板审批） | 能 |
| `disabled` | 被手动禁用 | 不能 |

### 3.1 方式一：扫码 / 注册码（激活即用）

1. 看板打开「注册中心」，上面有长期有效的注册码和二维码，二维码内容形如
   `http://192.168.1.23:8200/register?code=rc_xxxx`（自动使用当前访问的 IP:端口，不含 localhost）；
2. 设备端在 SDK 配置里填入平台地址和该注册码，注册后设备直接是 `active`；
3. 注册码长期有效、不限次数；可在注册中心点「重新生成」作废旧码。

### 3.2 方式二：手动录入（适合 Web / 模拟器 / 无相机环境）

1. Web 端在页面右下角悬浮球填入平台地址（如 `192.168.1.23:8200`，可省略 `http://`），注册码留空；小程序端在 SDK 配置里只填 `platform`、不填 `registerCode`；
2. 注册后设备进入 `pending`；
3. 在看板「注册中心 → 待确认设备」点「审批通过」，或「设备管理」里把状态改为 active；
4. 审批前业务请求保持直连，不影响开发；审批后下一次请求自动开始抓包，无需重启应用。

### 3.3 设备管理

- 注册中心下方和「设备管理」页都能看到全部设备：在线状态、名称、App、平台、来源、会话数、最近活跃时间；
- 支持改名、禁用 / 启用、单台删除、勾选批量删除、一键清空所有设备；
- App 卸载重装会按新设备重新注册（不做合并），用批量删除清理即可。

## 4. SDK 接入

### 4.0 统一拦截层（先了解这一层）

所有端共用同一套拦截内核，差异只在「被 hook 的网络 API」：

| 包 | 适用场景 | 被替换的 API |
| --- | --- | --- |
| `@fetch-tools/fetchproxy-core` | 统一拦截层（一般不直接使用） | 注册、心跳、信封编解码、转发、兜底、规则匹配 |
| `@fetch-tools/fetchproxy-sdk-web` | 浏览器 Web | `window.fetch`、`XMLHttpRequest` |
| `@fetch-tools/fetchproxy-plugin-vite` | Vite 工程自动注入 sdk-web | 构建期虚拟入口 |
| `@fetch-tools/fetchproxy-plugin-webpack` | Webpack 5 工程自动注入 sdk-web | 构建期虚拟入口 |
| `@fetch-tools/fetchproxy-sdk-weapp` | 微信小程序 | `wx.request` |
| `@fetch-tools/fetchproxy-sdk-uniapp` | UniApp（H5 / 各家小程序 / App） | `uni.request` |
| `@fetch-tools/fetchproxy-sdk-taro` | Taro（H5 / 各家小程序 / RN） | `Taro.request` |

统一行为：平台不可达、设备待审批 / 被禁用时自动回退到原始请求，开发不被阻塞；身份持久化在各端本地存储（浏览器 localStorage / 小程序 Storage），刷新或重启不丢失。

> 仓库内各包已通过 npm workspaces 关联，根目录执行一次 `npm install` 即可互相引用；外部项目等 npm 发版后按下面的包名直接安装。

### 4.1 Web · Vite 插件（推荐，零手工配置）

```bash
npm i -D @fetch-tools/fetchproxy-plugin-vite
```

`vite.config.js`：

```js
import { defineConfig } from 'vite';
import { fetchTools } from '@fetch-tools/fetchproxy-plugin-vite';

export default defineConfig({
  plugins: [
    fetchTools({
      platform: 'http://192.168.1.23:8200',   // 平台地址
      app: { name: 'my-h5', platform: 'web', version: '1.0.0' },
      // registerCode: 'rc_xxxx',             // 填入后注册即 active，不填则手动注册待审批
      // include: ['**/api/**'],              // 只抓匹配的 URL
      // exclude: ['**/ping'],                // 排除
    }),
  ],
});
```

- 插件只在 `vite` 开发服务器（`serve`）生效，**生产构建零残留**；
- 启动后页面右下角自动出现悬浮球，首次加载自动完成注册。

### 4.2 Web · Webpack 插件（webpack 5）

```bash
npm i -D @fetch-tools/fetchproxy-plugin-webpack
```

CJS 配置（`webpack.config.js`）：

```js
const { FetchToolsWebpackPlugin } = require('@fetch-tools/fetchproxy-plugin-webpack');

module.exports = {
  mode: 'development',
  plugins: [
    new FetchToolsWebpackPlugin({
      platform: 'http://192.168.1.23:8200',
      app: { name: 'my-web', platform: 'web' },
      // registerCode: 'rc_xxxx',
      // include: ['**/api/**'],
    }),
  ],
};
```

ESM 配置（`webpack.config.mjs`）写法相同：`import FetchToolsWebpackPlugin from '@fetch-tools/fetchproxy-plugin-webpack'`。

- 插件仅在 `mode !== 'production'` 时注入，生产构建零残留；
- 不需要手工改业务入口，插件通过独立虚拟入口自动初始化 sdk-web。

### 4.3 Web · 裸 SDK（任意工程 / 非 Vite / 非 Webpack）

```bash
npm i @fetch-tools/fetchproxy-sdk-web
```

```js
import { createFetchTools } from '@fetch-tools/fetchproxy-sdk-web';

const fp = createFetchTools({
  platform: 'http://192.168.1.23:8200',
  app: { name: 'my-h5', platform: 'web' },
  include: ['**/api/**'],
  // platform 也可以留空，完全通过悬浮球手工录入
});
fp.install();
```

### 4.4 微信小程序 SDK

```bash
npm i @fetch-tools/fetchproxy-sdk-weapp
```

在小程序入口 `app.js` 尽早初始化（必须早于业务的 `wx.request` 调用）。

常规小程序工程里 `wx` 是全局对象，直接用即可：

```js
import { createWeappProxy } from '@fetch-tools/fetchproxy-sdk-weapp';

const fp = createWeappProxy({
  platform: 'http://192.168.1.23:8200',   // 电脑局域网 IP，不能用 localhost
  app: { name: 'my-weapp', platform: 'weapp', version: '1.0.0' },
  // registerCode: 'rc_xxxx',             // 填注册码：注册即 active；不填：待看板审批
  include: ['**/api/**'],
});
fp.install(); // 替换 wx.request；配置了 platform 时会自动发起注册

App({
  globalData: { fp },
  onLaunch() {
    // 也可以稍后手动注册 / 切换平台：fp.connect('http://192.168.1.23:8200', 'rc_xxxx')
  },
});
```

如果你的工程（TypeScript、独立分包、测试环境等）拿不到全局 `wx`，可以显式把 API 对象传进来，行为完全一致：

```js
import wx from 'weapp-api'; // 或你工程内对 wx 的封装/导入方式
import { createWeappProxy } from '@fetch-tools/fetchproxy-sdk-weapp';

const fp = createWeappProxy({
  wx, // 显式传入，优先级高于全局 wx；需包含 request / getStorageSync / setStorageSync / removeStorageSync
  platform: 'http://192.168.1.23:8200',
  app: { name: 'my-weapp', platform: 'weapp', version: '1.0.0' },
});
fp.install();
```

接入注意：

- 微信开发者工具：「详情 → 本地设置」勾选**不校验合法域名、TLS 版本以及 HTTPS 证书**，否则局域网 HTTP 地址会被拦截；
- 真机调试：手机与电脑连同一 WiFi，使用电脑局域网 IP；仅在开发版 / 调试模式下使用；
- 小程序没有 DOM，**没有悬浮球**：不填注册码时设备进入 `pending`，去看板「注册中心」审批即可；审批前请求自动直连；
- 身份保存在小程序 Storage，卸载 / 清缓存后按新设备重新注册。

### 4.5 UniApp SDK

```bash
npm i @fetch-tools/fetchproxy-sdk-uniapp
```

在 `main.js` 入口初始化，H5、微信小程序等各家小程序、App 端统一 hook `uni.request`。

**先说关键前提：CLI / Vite 工程（vue-cli、vite 构建的 uni-app 项目）中不存在全局 `uni`，即 `globalThis.uni` 为 `undefined`**，必须先 import 再通过配置项显式传入，否则 SDK 抛出「当前环境不存在全局 uni.request」。推荐把显式传入作为标准写法，HBuilderX 工程同样适用：

```js
import uni from '@dcloudio/uni-app'; // 按工程实际导入方式，部分工程是 import * as uni
import { createUniappProxy } from '@fetch-tools/fetchproxy-sdk-uniapp';

// 必须在任何 uni.request 业务调用之前
const fp = createUniappProxy({
  uni, // 显式传入，优先级高于全局 uni；需包含 request 与同步 Storage 方法
  platform: 'http://192.168.1.23:8200',
  app: { name: 'my-uniapp', platform: 'uniapp' },
  // registerCode: 'rc_xxxx',
  include: ['**/api/**'],
});
fp.install();
```

HBuilderX 图形化工程里 `uni` 通常是全局对象，此时可以不传 `uni` 参数（SDK 内部回退读取全局 `uni`）：

```js
import { createUniappProxy } from '@fetch-tools/fetchproxy-sdk-uniapp';

const fp = createUniappProxy({
  platform: 'http://192.168.1.23:8200',
  app: { name: 'my-uniapp', platform: 'uniapp' },
  // registerCode: 'rc_xxxx',
  include: ['**/api/**'],
});
fp.install();
```

Vue 3 + CLI / Vite 工程的 `main.js` 完整示例（注意显式传入 `uni`）：

```js
import { createSSRApp } from 'vue';
import App from './App.vue';
import uni from '@dcloudio/uni-app';
import { createUniappProxy } from '@fetch-tools/fetchproxy-sdk-uniapp';

// 必须在任何 uni.request 业务调用之前
const fp = createUniappProxy({
  uni,
  platform: 'http://192.168.1.23:8200',
  app: { name: 'my-uniapp', platform: 'uniapp' },
});
fp.install();

export function createApp() {
  const app = createSSRApp(App);
  app.config.globalProperties.$fp = fp;
  return { app };
}
```

注意事项：

- `uni` 配置项优先级高于全局 `uni`；传入对象需包含 `request` 与同步 Storage 方法（`getStorageSync` / `setStorageSync` / `removeStorageSync`）；
- 必须在任何 `uni.request` 调用之前执行 `install()`，只放在应用入口，不要放在业务页面；
- 小程序产物同样需要在微信开发者工具勾选「详情 → 本地设置 → 不校验合法域名、TLS 版本以及 HTTPS 证书」。

### 4.6 Taro SDK

```bash
npm i @fetch-tools/fetchproxy-sdk-taro
```

在 Taro 应用入口（`app.ts` / `app.jsx` / `app.vue`）初始化，hook Promise 风格的 `Taro.request`，同时兼容 `success/fail/complete` 回调写法。

**重要：Taro 工程默认不存在全局 `Taro` 对象**，必须先 `import Taro from '@tarojs/taro'` 并通过配置项显式传入，否则 SDK 会抛出「当前环境不存在全局 Taro.request」。

React 版入口 `app.tsx`：

```js
import Taro from '@tarojs/taro';
import { Component } from 'react';
import { createTaroProxy } from '@fetch-tools/fetchproxy-sdk-taro';

const fp = createTaroProxy({
  Taro, // 显式传入 Taro API（必填，工程内没有全局 Taro）
  platform: 'http://192.168.1.23:8200',
  app: { name: 'my-taro', platform: 'taro', version: '1.0.0' },
  // registerCode: 'rc_xxxx',
  include: ['**/api/**'],
});
fp.install(); // 替换 Taro.request，配置了 platform 时自动注册

export default class App extends Component {
  componentDidMount() {
    // 也可稍后手动注册：fp.connect('http://192.168.1.23:8200', 'rc_xxxx')
  }
  render() { return this.props.children; }
}
```

Vue 3 版入口 `app.ts`：

```js
import { createSSRApp } from 'vue';
import Taro from '@tarojs/taro';
import App from './App.vue';
import { createTaroProxy } from '@fetch-tools/fetchproxy-sdk-taro';

const fp = createTaroProxy({
  Taro,
  platform: 'http://192.168.1.23:8200',
  app: { name: 'my-taro', platform: 'taro' },
  // registerCode: 'rc_xxxx',
  include: ['**/api/**'],
});
fp.install();

export function createApp() {
  const app = createSSRApp(App);
  return { app };
}
```

注意事项：

- `Taro` 参数同时支持 `Taro` / `taro` 两种大小写配置名；传入对象需包含 `request` 与 `getStorageSync` 等同步 Storage 方法；
- 初始化必须早于页面 / 组件里的任何 `Taro.request` 调用，因此只放在应用入口，不要放在业务页面；
- 微信小程序产物同样需要在开发者工具勾选「不校验合法域名」；
- 升级 Taro 大版本后若请求行为变化，先调 `fp.restore()` 验证是否为 hook 冲突。

### 4.7 通用配置项

所有 SDK 配置字段一致（`floatingBall` 仅 Web 端生效）：

| 字段 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- |
| `platform` | 否* | 无 | 平台地址；Web 留空时可用悬浮球录入，小程序端建议直接填写或调 `connect()` |
| `app.name` / `app.platform` | 是 | - | 应用名与平台标识（web / weapp / uniapp / taro / android / ios / node） |
| `app.bundleId` / `app.version` | 否 | - | 应用标识与版本 |
| `registerCode` | 否 | 无 | 注册码，填了注册即 active |
| `enabled` | 否 | `true` | 总开关，可运行时切换 |
| `include` / `exclude` | 否 | `[]` | URL 通配符黑白名单，exclude 优先 |
| `failover` | 否 | `direct` | 平台异常时自动直连兜底（当前版本仅支持 `direct`，字段预留扩展） |
| `floatingBall` | 否 | `true` | 仅 sdk-web：是否显示右下角悬浮球 |
| `tags` | 否 | `{}` | 会话自定义标签 |
| `wx` / `uni` / `Taro` | 否 | 全局对象 | 显式传入端 API 对象；Taro 工程无全局 `Taro`，该字段为必填（也支持小写 `taro`） |

### 4.8 实例方法（各端一致）

```js
fp.install();                      // 安装拦截（小程序端替换 wx/uni/Taro.request）
fp.connect(platform, registerCode);// 手动发起注册 / 切换平台
fp.reregister();                   // 清除本地身份并重新注册
fp.setEnabled(false);              // 暂停抓包（请求恢复直连）
fp.setRules('include', ['**/api/**']);
fp.restore();                      // 完全卸载拦截，还原原生请求 API
fp.getState();                     // 当前身份与连接状态
fp.onStateChange((state) => {});   // 订阅状态变化（可用来做自定义调试面板）
```

### 4.9 Web 悬浮球说明（仅 sdk-web / 两个构建插件）

右下角蓝色 ⚡ 圆球，点击展开面板：

- 连接状态共六种：未配置、注册中...、待审批（提示去看板审批，期间请求直连）、已连接（显示设备名和 deviceId）、设备已被禁用、连接失败（显示降级次数，业务请求自动直连）；
- 平台配置：填写 / 修改平台地址（可省略 `http://`）、选填注册码，点「连接并注册」立即注册；
- 「重新注册」会清除本地身份并按当前填写的地址重新注册（等同于切换平台 / 注销后重注册）；
- 抓包总开关与 include / exclude 规则（每行一个通配符）编辑；
- 「打开看板」一键跳转到平台看板。

### 4.10 拦截范围与边界

- Web：自动拦截 `window.fetch` 与 `XMLHttpRequest`；
- 小程序三端：拦截 `wx.request` / `uni.request` / `Taro.request`；`uploadFile`、`downloadFile`、WebSocket 暂不支持；
- 平台不可达、超时、设备待审批 / 被禁用时自动降级直连，开发不会被工具阻塞；
- 小程序 `GET` 请求若以 `data` 传参，SDK 会自动合并到 URL 查询串后再转发；
- **请求头转发一律以 relay 实际收到的头为准**：业务请求与 relay 请求经过同一个运行时网络层（微信 / UniApp / Taro / 浏览器），运行时对 header 的自动补全（有 body 时默认补 `content-type: application/json`、自动注入 `user-agent` 等）、保留头禁止项、大小写规范化，与业务直连目标服务时的处理完全一致；信封里的 headers 只用于请求体类型识别等元信息，不再作为转发权威，业务设置了但被运行时拒绝的头（如小程序 `Referer`）直连同样发不出去；
- 平台转发前只做三类剔除：`x-fp-*` 协议头（如 `x-fp-envelope`）、hop-by-hop 传输层头（`host`、`content-length`、`connection` 等）、以及 `referer` / `cookie` 这类描述「端 → 平台」这段连接的上下文头（relay 链路里它们指向平台而非真实目标，转发会语义错误），其余头原样转发，看板会话详情里看到的请求头就是目标服务实际收到的头（所见即所收）；
- 小程序业务代码若在 `header` 里传了数字型值（如 `userId: 21236`），平台归一化时会统一转成字符串，避免底层请求库报错；
- SDK 仍会在 hook 阶段按运行时规则把缺省的 `content-type` 补进信封，用于请求体类型识别（`bodyMeta`）和新旧版本互通，不影响上述转发策略；
- 纯浏览器注入模式下无法携带 HttpOnly Cookie 等 JS 禁带头（浏览器限制），Cookie/Session 鉴权接口请使用构建插件的 devServer proxy 模式（M2 提供）。

## 5. 看板使用指南

访问 `http://<平台地址>:8200`，顶部四个面板，地址栏路径可直接刷新 / 收藏：

| 面板 | 路径 | 用途 |
| --- | --- | --- |
| 注册中心 | `/` | 注册码 / 二维码、待确认设备审批、已注册设备列表 |
| 设备管理 | `/devices` | 设备检索、改名、禁用、批量删除、一键清空 |
| Mock 管理 | `/mocks` | 全部 Mock 规则的增删改查与启停 |
| 实时会话 | `/sessions` | 抓包会话列表与详情 |

### 5.1 实时会话

- 顶部筛选：设备、HTTP 方法、状态码区间、URL 关键字、仅看 Mock、暂停实时、清空会话；
- 左侧列表：时间、设备、方法、状态（进行中显示 `…`，出错显示红色错误码）、URL、耗时；Mock 会话带紫色 `MOCK` 标记，并提供「停止 Mock」快捷按钮；
- 右侧详情，三个 Tab：
  - **Request**：请求链接、Query 参数表、请求头、请求体（JSON 自动格式化），顶部「复制 cURL」一键生成 cURL 命令（HTTP/IP 访问也能复制）；
  - **Response**：响应码、响应头、响应体（JSON 自动格式化，二进制显示 base64）；
  - **Mock**：与当前请求相关的 Mock 规则列表，可直接启停、编辑，或点「+ 添加 Mock」。

### 5.2 添加 / 编辑 Mock（会话内直接完成）

1. 在会话详情的 Mock Tab 点「+ 添加 Mock」；
2. 弹窗自动带入本次请求的方法、URL、响应状态码、响应头、响应体，可随意修改；
3. 选择范围：仅当前设备（默认）/ 按 App / 全局，可设置响应延迟模拟慢接口；
4. 确认添加后规则立即启用，下一次匹配请求直接返回 Mock 内容（响应带 `X-Fp-Mocked: true`，不触达真实服务）；
5. 已有规则点「编辑」在同一弹窗修改，保存即生效。

### 5.3 Mock 规则与互斥

- 匹配方式：HTTP 方法（不填为任意）+ URL 通配符（`*` 单段、`**` 跨路径段，如 `**/v1/orders/*`）；
- 优先级：设备 > App > 全局，同范围按更新时间新者优先；
- **同一条请求最多只能有一条规则处于启用状态**：启用新规则时会自动停用与之匹配的其他规则，界面有二次确认；
- Mock 管理页可看每条规则的命中次数与最近命中时间。

## 6. 典型场景分步操作

### 场景 A：前端项目第一次接入

1. `npm start -- --port 8200` 启动平台，浏览器开 `http://localhost:8200`；
2. 工程接入 Vite 插件（或 SDK），`platform` 填 `http://localhost:8200`，启动 dev server；
3. 页面右下角悬浮球显示「等待审批」→ 看板注册中心点「审批通过」；
4. 操作页面发请求 → 看板「实时会话」按设备查看完整请求 / 响应。

### 场景 B：手机连同一台平台

1. 手机与电脑连同一 WiFi，看板用电脑局域网 IP 打开（如 `http://192.168.1.23:8200`）；
2. H5 页面用悬浮球录入平台地址 + 注册码；微信小程序 / UniApp / Taro 工程按 4.4 ~ 4.6 接入对应 SDK，`platform` 填局域网 IP、`registerCode` 填注册码；
3. 设备激活后即可在会话列表按设备筛选；不填注册码时先在注册中心审批。

### 场景 C：把某个接口 Mock 掉

1. 先正常发一次请求，在实时会话里选中该会话 → Mock Tab → 「+ 添加 Mock」；
2. 修改响应体为期望数据，确认添加；
3. 再次请求即命中 Mock（列表出现 MOCK 标记）；点行内「停止 Mock」或在 Mock Tab 停用规则即可恢复真实请求。

### 场景 D：平台故障 / 忘记启动

无需处理。SDK 检测到平台不可用会自动直连真实接口，悬浮球状态变为「降级中」并计数；平台恢复后自动回到抓包链路。

## 7. CLI 参考

npm 发版后全局安装 `npm i -g @fetch-tools/fetchproxy-server` 即可获得 `fetch-tools` 命令；仓库源码内用下方等价 node 命令。

```bash
# 启动服务
fetch-tools start [--port 8200] [--host 0.0.0.0] [--config ./fetch-tools.config.js] [--data-dir ./.fetch-tools]

# 设备运维
fetch-tools device list [--status pending|active|disabled]
fetch-tools device approve <deviceId>
fetch-tools device disable <deviceId>
fetch-tools device remove  <deviceId>

# 查看当前注册码
fetch-tools qrcode

# 版本
fetch-tools --version
```

仓库源码内等价命令：`node packages/server/bin/fetch-tools.js <上述参数>`。

### 7.1 发布后的三种使用方式

```bash
# 方式一：全局安装（推荐长期使用）
npm i -g @fetch-tools/fetchproxy-server
fetch-tools start --port 8200

# 方式二：npx 免安装临时运行
npx @fetch-tools/fetchproxy-server start --port 8200

# 方式三：作为项目依赖固定版本
npm i -D @fetch-tools/fetchproxy-server
npx fetch-tools start --port 8200
```

注意事项：

- 全局 / npx 安装后命令名仍是 `fetch-tools`，参数与源码方式完全一致；
- 不指定 `--data-dir` 时，数据落在**当前工作目录**的 `.fetch-tools/`，建议固定在一个专用目录启动，避免换目录后看不到之前注册的设备；
- `better-sqlite3` 是可选依赖，安装失败会自动降级 JSON 文件存储，不影响启动；
- 业务工程只安装自己需要的 SDK 包即可，例如 Web 工程装 `@fetch-tools/fetchproxy-plugin-vite`，微信小程序装 `@fetch-tools/fetchproxy-sdk-weapp`，平台服务不需要每个业务工程都装。

## 8. 故障排查

| 现象 | 原因 / 处理 |
| --- | --- |
| 页面看不到悬浮球 | 确认访问的是自己的 dev 端口（示例固定 `5280`）；强刷 `Cmd+Shift+R`；检查插件只在 dev 模式生效 |
| 设备一直「等待审批」 | 手动注册需要在看板注册中心审批；或在配置里填注册码注册即激活 |
| 会话先出现 `…` 后变状态码 | 正常现象，表示请求进行中；只有红色错误码才是真失败 |
| 请求 200 但页面报错 / 自动发了两次 | 多为旧版本缓存，强刷页面；当前版本响应已强制 `no-store` 并剥离编码 / 缓存头 |
| 手机打不开看板 | 确认同网段、用电脑局域网 IP 而非 localhost；检查电脑防火墙是否放行端口 |
| 小程序请求完全不上报 | 微信开发者工具勾选「详情 → 本地设置 → 不校验合法域名、TLS 版本以及 HTTPS 证书」；确认 `fp.install()` 早于业务请求执行；`getState()` 查看设备状态 |
| 报「当前环境不存在全局 uni.request / Taro.request」 | CLI / Vite 工程没有全局 `uni`、Taro 工程没有全局 `Taro`，必须 `import uni from '@dcloudio/uni-app'` / `import Taro from '@tarojs/taro'` 后通过配置项 `uni` / `Taro` 显式传入（见 4.5 / 4.6） |
| 转发后目标服务收不到 `content-type` / `user-agent` | 业务未显式传 `content-type` 时由小程序运行时在原生层自动补，旧版本平台只按信封头转发导致丢失；升级到 `0.2.0` 及以上，平台一律以 relay 实际收到的头为准转发，与直连行为一致（见 4.10） |
| 小程序设备一直待审批 | 小程序没有悬浮球，需在看板注册中心手动审批；或在 SDK 配置 `registerCode` 注册即激活 |
| `better-sqlite3` 安装失败 | 不影响使用，会自动降级 JSON 文件存储，启动日志有提示 |
| Ctrl+C 停不掉 | 当前版本已修复（强制断开连接后退出）；如遇卡死可 `lsof -i :8200` 找进程后 `kill` |
| 端口被占用 | 换端口启动：`npm start -- --port 9000`，同步修改 SDK 的 platform 地址 |
| 端上 Network 里转发请求长什么样 | 形如 `http://<平台>:8200/proxy/<目标域名>/<原path>?<原query>`，可直接辨认目标接口；真实 URL 仍以信封为准 |

## 9. 注意事项

- 平台默认监听 `0.0.0.0` 且管理 API 无鉴权，**不要暴露到公网**；
- 脱敏字段（默认 password/token/authorization 等）只影响看板落库副本，转发给真实服务的数据保持原样；
- 会话仅存内存，平台重启即清空；需要留存请在清空前用 HAR 导出（M2）；
- 小程序三端当前只拦截 `wx.request` / `uni.request` / `Taro.request`（HTTP/HTTPS），`uploadFile`、`downloadFile`、WebSocket 暂不支持；
- 小程序平台地址必须是局域网可达的 IP，且仅适用于开发版 / 开发者工具调试，正式版受合法域名与 HTTPS 限制不可用；
- 本工具定位为调试效率工具，禁止接入生产环境流量。

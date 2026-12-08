# 04 · 上报端 SDK 设计

## 1. SDK 家族

| 端 | 包名 / 产物 | 拦截点 | 入网方式 |
| --- | --- | --- | --- |
| Web 核心库 | `@fetch-tools/fetchproxy-sdk-web` | `window.fetch`、`XMLHttpRequest` | 悬浮球手动录入 / 插件预填自动注册 |
| Vite 插件 | `@fetch-tools/fetchproxy-plugin-vite` | 注入 SDK + devServer 代理 | 预填平台地址，首启自动注册 |
| Webpack 插件 | `@fetch-tools/fetchproxy-plugin-webpack` | 注入 SDK + devServer 代理 | 同上（M2） |
| Android | `com.fetch-tools:sdk-android`（Kotlin） | OkHttp `Interceptor` | 扫码 / `fetch-tools://` Deeplink / 调试面板 |
| iOS | `FetchToolsSDK`（Swift，SPM/Pod） | `URLProtocol` | 扫码 / URL Scheme / 调试面板 |

所有端共享 [02-protocol.md](./02-protocol.md) 的 Proto v1。

### 1.1 统一配置

```ts
interface FetchToolsConfig {
  platform: string;                  // 平台地址，如 http://192.168.1.20:8200
  app: { name: string; bundleId?: string; version?: string; platform: 'web' | 'android' | 'ios' | 'node' };
  registerCode?: string;             // 扫码带入，省略则手动注册 → pending
  enabled?: boolean;
  include?: string[];                // 通配符，默认全抓
  exclude?: string[];
  maxBodySize?: number;              // 以平台下发为准
  failover?: 'direct' | 'fail';      // 默认 direct
  timeoutMs?: number;                // 默认 30000
  tags?: Record<string, string>;
  floatingBall?: boolean;            // Web 悬浮球，默认 true
  debug?: boolean;
}
```

### 1.2 统一行为

1. **身份自管理**：clientId 生成、注册、心跳（60s）、身份持久化、401 自动重注册，业务无感知；
2. **未激活不拦截**：无身份或设备 `pending`/`disabled` 时业务请求保持直连，SDK 后台重试注册 / 等待审批；
3. **范围过滤**：include/exclude 通配符，平台地址与静态资源默认排除；
4. **每请求 UUID** 作为 `X-Fp-Request-Id`；
5. **失败降级**：平台连接失败、超时、5xx 自动直连；`DEVICE_PENDING` 期间直连并在面板显示「等待审批」；
6. **可卸载**：保存原始引用，`restore()` 完全还原。

## 2. 注册状态机

```mermaid
stateDiagram-v2
  [*] --> Idle: 初始化，读本地身份
  Idle --> Registering: 无身份
  Registering --> Active: 带注册码 → active
  Registering --> Pending: 手动注册 → pending，等待看板审批
  Registering --> Idle: 注册失败，退避重试，期间直连
  Pending --> Active: 心跳轮询发现已审批
  Active --> Active: 心跳 + 转发
  Active --> Registering: 401 令牌失效
  Active --> Disabled: DEVICE_DISABLED
  Disabled --> Registering: 面板重新注册
```

持久化：Web `localStorage['fetch-tools:identity']`；Android MMKV/SharedPreferences；iOS NSUserDefaults。沙箱隔离天然保证同机不同 App 标识不同；重装即新设备，不做合并。

## 3. Web 核心 SDK（`@fetch-tools/fetchproxy-sdk-web`）

### 3.1 API 与悬浮球

```ts
import { createFetchTools } from '@fetch-tools/fetchproxy-sdk-web';

const fp = createFetchTools({
  platform: 'http://192.168.1.20:8200',   // 可留空，悬浮球录入
  app: { name: '商城H5', platform: 'web' },
  include: ['**/api/**'],
});
fp.install();
// fp.setEnabled(false) / fp.restore() / fp.openPanel()
```

悬浮球（Shadow DOM 注入，右下角可拖动，小圆点态 + 展开面板）：

| 区块 | 内容 |
| --- | --- |
| 连接状态 | 未配置 / 注册中 / 等待审批（pending）/ 已连接（设备名 + deviceId）/ 降级中（计数）/ 已禁用 |
| 平台配置 | 地址输入（`192.168.1.20:8200` 自动补 `http://`）、注册码（可选）、连接并注册 |
| 身份管理 | deviceId 展示、重新注册、切换平台、注销本地身份 |
| 抓包开关 | 总开关、include/exclude、tags |
| 快捷入口 | 新标签打开看板、复制接入信息 |

### 3.2 fetch 拦截

- 包装 `window.fetch`，兼容 `url + init` 与 `Request` 两种入参；
- 转发到 `/capture/v1/relay`，携带 `X-Fp-*` 头与信封；
- 返回保持 `Response` 语义，`json()/text()/blob()` 行为不变；
- `Request` 入参 `clone()` 解决 body 一次性消费，保证降级可重发。

### 3.3 XHR 拦截

- 代理 `open`（记 method/url）、`setRequestHeader`（收集头）、`send`（接管）；
- 内部新 XHR 请求平台，同步 `readyState/status/response` 并派发 `readystatechange/load/error/timeout/progress`；
- `upload.onprogress` 透传上传进度。

### 3.4 Body 处理

| 类型 | 转发 | bodyMeta |
| --- | --- | --- |
| `string` / `URLSearchParams` | 原样 | `text` / `form` |
| `FormData` | 原样，浏览器生成 boundary | `multipart`，记录字段元信息 |
| `Blob` / `ArrayBuffer` / TypedArray | 原字节 | `binary` |
| `ReadableStream` | 直接转发不缓冲 | `binary`，不可降级重发 |

### 3.5 边界

- HttpOnly Cookie 与 forbidden 头（Host/UA/Referer）JS 不可设 → 进信封由平台重建；Cookie 鉴权场景用插件 proxy 模式；
- 不可重读流在平台中途失败时抛与原生一致的网络错误。

## 4. Vite 插件（`@fetch-tools/fetchproxy-plugin-vite`）

```ts
import { fetchTools } from '@fetch-tools/fetchproxy-plugin-vite';

export default {
  plugins: [
    fetchTools({
      platform: 'http://192.168.1.20:8200',
      app: { name: '商城H5', platform: 'web' },
      mode: ['inject', 'proxy'],        // 默认双模式
      proxyRules: { '/api': 'https://api.example.com' },
    }),
  ],
};
```

- `inject`：`transformIndexHtml` 注入带配置的 sdk-web；
- `proxy`：配置 `server.proxy`，Node 侧补全信封头 / 设备头（含 Cookie），插件进程维护独立身份文件 `node_modules/.cache/fetch-tools/identity.json`；
- 仅 `serve` 模式生效，生产构建零残留。

## 5. Webpack 插件（M2）

`html-webpack-plugin` 钩子注入（无插件时 entry banner 兜底）；改写 `devServer.proxy` 在 `onProxyReq` 补 `X-Fp-*` 头；`NODE_ENV=production` 自动停用。

## 6. Android SDK（Kotlin）

入网三路径：App 内扫码 / `fetch-tools://register?platform=...&code=...` Scheme / debug 调试面板（摇一摇）手动录入；身份落 MMKV。

```kotlin
CaptureHub.init(this, FetchToolsConfig(
  platform = "http://192.168.1.20:8200",
  app = AppMeta(name = "商城App", bundleId = "com.example.shop", version = "1.4.0"),
))

class FetchToolsInterceptor : Interceptor {
  override fun intercept(chain: Interceptor.Chain): Response {
    val original = chain.request()
    val identity = FetchTools.activeIdentityOrNull() ?: return chain.proceed(original) // 未激活不拦截
    val envelope = EnvelopeBuilder.from(original, identity).build()
    val relay = original.newBuilder()
      .url(FetchTools.config.relayUrl())
      .header("X-Fp-Version", "1")
      .header("X-Fp-Device-Id", identity.deviceId)
      .header("X-Fp-Device-Token", identity.deviceToken)
      .header("X-Fp-Request-Id", envelope.rid)
      .header("X-Fp-Envelope", envelope.toBase64Url())
      .build()
    return try { chain.proceed(relay) }
      catch (e: IOException) { if (FetchTools.config.failover == DIRECT) chain.proceed(original) else throw e }
  }
}
```

约束：debug 源集 `network_security_config.xml` 仅对平台 host 开 cleartext，release 不带；小 body 预读 `Buffer` 支持降级，multipart/大文件自定义 `RequestBody` tee；`HttpURLConnection` 提供 `URLStreamHandlerFactory` 兜底，Cronet/raw socket 不在范围。

## 7. iOS SDK（Swift）

入网：`fetch-tools://` Scheme / Universal Link、调试悬浮窗手动录入、初始化预填；身份落 NSUserDefaults。

- `URLProtocol` 子类 + property 打标防环路；独立 `URLSession`（不注册本 Protocol）发 relay 请求；回调原样桥接 `URLProtocolClient`；
- 优先注入 `URLSessionConfiguration.protocolClasses`，共享单例场景的 swizzle 显式标注风险；
- `httpBodyStream` 先缓冲（受 maxBodySize 约束）；
- ATS 针对平台 host 配例外域；iOS 14+ 局域网授权弹窗提前引导；
- WKWebView 不可拦截 → `WKUserScript` 注入 sdk-web（含悬浮球）在 JS 层注册拦截；
- 发布 SPM 优先，兼 CocoaPods subspec 与 ObjC 桥接头。

## 8. 降级策略汇总

| 故障点 | SDK 行为 |
| --- | --- |
| 无身份 / pending 审批中 | 直连，后台注册 / 心跳轮询审批结果 |
| 平台不可达 / 超时 / 5xx | 直连原始目标，记 failover |
| 401 令牌失效 | 清身份重注册，本次直连 |
| 403 DEVICE_PENDING | 直连，面板提示等待审批 |
| 403 DEVICE_DISABLED | 不降级不重发，面板提示去看板处理 |
| TARGET_BLOCKED | 不降级，按业务错误抛出，看板留痕 |
| 不可重读流中途失败 | 抛网络错误，与未接入行为一致 |

## 9. 后续端

Node 服务端 SDK（undici 包装，身份写本地文件）、微信小程序（`wx.request`）、Flutter（`dart:io`）、RN（复用原生双端）。

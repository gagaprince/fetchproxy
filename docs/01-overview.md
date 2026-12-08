# 01 · 总体架构设计

## 1. 背景与问题

开发 / 测试环境下，移动端与前端的接口调试高度依赖抓包。传统方案（Charles、Fiddler、mitmproxy）是**网络层中间人代理**，存在固有问题：

| 问题 | 根因 |
| --- | --- |
| 手机要安装并信任 CA 证书 | HTTPS 中间人解密必须让设备信任代理的根证书 |
| Android 7+ 抓不到 HTTPS | 应用默认只信任系统 CA，用户手动安装的证书不生效（需改 `networkSecurityConfig`，线上包有泄露风险） |
| 换设备初始化成本高 | 每台新设备都要装证书、配 WiFi 代理、调 SSL Proxying 名单 |
| 前端本地开发链路绕 | 浏览器证书告警、devServer 代理与抓包代理互相嵌套 |

## 2. 设计目标与非目标

### 2.1 目标

1. **零证书接入**：任何端不需要安装、信任任何证书；
2. **设备自助入网**：新设备通过扫码或手动录入平台地址即可注册，身份持久保存，换设备无需任何证书 / 代理初始化；
3. **设备可区分、可管理**：每台设备注册后获得平台分配的设备标识，看板按设备维度区分、筛选、审批、删除流量来源；
4. **完整会话留痕**：请求行、请求头、请求体、响应状态、响应头、响应体、耗时、字节数全部可查；
5. **平台级 Mock 管理**：在看板上编辑、启停 Mock 规则，命中规则的请求由平台直接返回 Mock 响应，不触达真实服务；
6. **实时可视化**：Web 看板实时展示会话流，支持按设备搜索、过滤、详情查看；
7. **业务无侵入 / 低侵入**：SDK 通过拦截器机制接入，业务代码不改一行；平台挂掉时默认自动降级为直连，不阻塞开发；
8. **多端统一协议**：Web、Android、iOS（后续 Node、小程序、Flutter、RN）共用同一套注册与上报协议、同一个看板。

### 2.2 非目标（v1 明确不做）

- 不做生产环境流量采集（无采样、无全链路埋点、无 APM）；
- 不做网络层 / 传输层抓包（不处理未经业务 SDK 发出的流量，如系统级请求、第三方原生库直连）；
- **不支持 WebSocket / HTTP3 抓包**，v1 只处理 HTTP/HTTPS（HTTP/1.1 与常规 HTTP/2 响应），近期无 WS 规划；
- 不做多租户 SaaS 与账号体系，v1 面向单个研发小组的局域网 / 单机部署，管理 API 不做鉴权。

## 3. 核心思路：应用层拦截 + 平台代请求

```
传统代理（网络层 MITM）：
  App ──TLS(需信任Charles证书)──> Charles ──TLS──> 真实服务

本方案（应用层拦截）：
  App 内 SDK 拦截业务请求
     └─ 明文 HTTP（内网）──> 平台服务端 ──TLS──> 真实服务
```

SDK 运行在业务进程内部，在请求**发出之前**就改写目标地址，因此根本不存在 TLS 中间人解密，自然不需要证书。对真实目标的 HTTPS 调用由平台服务端在服务器侧正常发起，证书校验走系统默认信任链。

## 4. 核心概念

| 概念 | 说明 |
| --- | --- |
| 平台服务端（Server） | Node 实现的 HTTP 服务，负责设备注册审批、Mock 匹配、信封转发、记录、回传、看板展示，npm 包 `@fetch-tools/fetchproxy-server` 发布（CLI 名 `fetch-tools`） |
| 上报端（Reporter） / SDK | 集成在业务工程里的拦截库，各形态共享同一协议 |
| 设备（Device） | 平台的一等身份维度。一次「某个 App 安装在某台设备上」的注册对应一个设备记录，分配 `deviceId` + `deviceToken` |
| 设备标识 | 平台生成的 `dev_xxxx`。**按 App 隔离**：同一台手机装两个 App 各自注册，得到两个标识；同一个 App 装在两台手机上也是两个标识 |
| 注册（Registration） | 设备首次向平台登记身份、领取设备标识与令牌的过程，支持扫码注册与手动注册两条路径 |
| 注册码（Register Code） | 看板生成的**长期有效**随机码，随二维码下发，把扫码设备关联为已审批设备；可在看板手动作废 |
| 设备状态 | `pending`（待确认，禁止转发）/ `active`（正常）/ `disabled`（禁用） |
| Mock 规则（Mock Rule） | 平台侧维护的匹配规则 + 模拟响应，命中后不转发真实目标，见 [03-server.md](./03-server.md) 第 4 章 |
| 信封请求（Envelope Request） | SDK 发往平台的 HTTP 请求，真实 URL、方法、头部等放在信封头 `X-Fp-Envelope` 中，详见 [02-protocol.md](./02-protocol.md) |
| 会话（Session） | 一次完整请求-响应的记录单元，是看板上的一行数据，归属于某台设备；**仅存内存，重启清空** |
| 降级（Failover） | 平台不可用时 SDK 自动改为直连真实目标的保护机制 |

### 4.1 设备身份模型

- SDK 首次启动时在本地生成持久 `clientId`（UUID），作为注册请求的幂等键；
- 注册成功后平台返回 `deviceId` 与 `deviceToken`，SDK 持久化保存（Web 用 localStorage、Android 用 MMKV/SharedPreferences、iOS 用 NSUserDefaults）；
- 各 App 的本地存储天然沙箱隔离，**同一物理设备上的不同 App 必然产生不同设备标识**，无需额外机制；
- 注册时 SDK 上报 App 元信息（应用名、bundleId、版本、平台）与设备指纹（系统、机型、UA 等），看板据此分组展示与编辑；
- **卸载重装 / 清缓存会丢失本地身份，按新设备重新注册**，平台不做设备合并；看板提供单删、批量删除与一键清空所有设备来清理重复数据；
- 设备档案持久化在 SQLite（原生模块不可用时降级为 JSON 文件），平台重启后设备不丢失。

## 5. 整体架构

```mermaid
flowchart LR
  subgraph 业务设备
    H5[H5 / 前端工程\nfetch · XHR]
    AD[Android App\nOkHttp]
    IOS[iOS App\nURLSession]
  end

  subgraph SDK 上报端
    WEB[Web SDK + 悬浮球配置面板\nVite/Webpack 插件]
    AND[Android SDK\n调试面板 · Deeplink]
    IOSSDK[iOS SDK\n调试面板 · URL Scheme]
  end

  subgraph 平台服务端 FetchTools Server[Node.js · npm 包 @fetch-tools/fetchproxy-server（CLI 命令 fetch-tools）]
    REG[设备注册服务\nRegistration]
    MOCK[Mock 引擎\n规则匹配]
    RELAY[转发引擎 Relay Engine]
    DSTORE[(设备库 / Mock 规则库\nSQLite，失败降级 JSON 文件)]
    STORE[(会话存储\n内存环形缓冲 重启清空)]
    API[REST API]
    WS[WebSocket 看板推送]
    UI[Web 看板：注册中心 · 设备管理 · Mock 管理 · 会话看板]
  end

  TARGET[真实业务服务\nHTTPS API]

  H5 --> WEB
  AD --> AND
  IOS --> IOSSDK
  WEB -->|注册 / 心跳 / 信封请求| REG
  AND -->|注册 / 心跳 / 信封请求| REG
  IOSSDK -->|注册 / 心跳 / 信封请求| REG
  REG --> DSTORE
  REG --> RELAY
  MOCK --> DSTORE
  RELAY -->|校验设备状态| DSTORE
  RELAY --> MOCK
  MOCK -->|未命中| RELAY
  RELAY -->|代请求 HTTPS| TARGET
  TARGET -->|响应| RELAY
  RELAY --> STORE
  RELAY --> WS
  API --> DSTORE
  API --> STORE
  WS -.实时事件.-> UI
  UI --> 浏览器
```

> 看板实时推送使用的 WebSocket 是平台与浏览器之间的内部通道，与「不抓取业务 WebSocket 流量」无关。

### 5.1 设备注册时序（扫码路径）

```mermaid
sequenceDiagram
  participant U as 开发者
  participant UI as 平台看板
  participant SDK as 设备 SDK
  participant Reg as 注册服务
  participant DB as 设备库

  U->>UI: 打开「注册中心」页
  UI->>Reg: 申请 / 查看长期注册码
  Reg-->>UI: 注册码 + 二维码（内容为平台注册 URL）
  U->>SDK: 手机扫码 / 打开注册链接
  SDK->>SDK: 解析出平台地址与注册码，读取本地 clientId 与设备指纹
  SDK->>Reg: POST /api/devices/register（code + app 元信息 + 指纹）
  Reg->>DB: 校验注册码，创建设备记录（active）
  Reg-->>SDK: 返回 deviceId / deviceToken / 平台配置
  SDK->>SDK: 持久化身份，心跳确认 active 后开始接管请求
  Reg-->>UI: WS 推送 device.registered，列表实时出现新设备
```

手动注册（无注册码）创建设备为 `pending`，看板「待确认」区一键审批后变 `active`；审批前该设备的转发请求会被平台拒绝（`DEVICE_PENDING`），SDK 面板提示等待确认、期间业务直连。

### 5.2 一次抓包的完整时序

```mermaid
sequenceDiagram
  participant Biz as 业务代码
  participant SDK as 上报 SDK（active）
  participant Cap as 平台服务端
  participant Mock as Mock 引擎
  participant API as 真实业务服务
  participant UI as Web 看板

  Biz->>SDK: 发起请求 GET https://api.x.com/v1/user
  SDK->>SDK: 拦截，构造信封（原始 URL/方法/头/体 + deviceId）
  SDK->>Cap: 信封请求（内网明文 HTTP，携带设备令牌）
  Cap->>Cap: 校验设备 active、拆信封、落内存会话(请求部分)
  Cap->>Mock: 按设备/App/全局顺序匹配规则
  alt 命中 Mock
    Mock-->>SDK: 直接返回规则定义的响应（X-Fp-Mocked: true）
  else 未命中
    Cap->>API: 按信封发起真实请求（HTTPS）
    API-->>Cap: 响应（状态码/头/体）
  end
  Cap->>Cap: 补全会话(响应部分、耗时、大小、mocked 标记)，更新设备 lastSeenAt
  Cap-->>SDK: 原样回传响应（含 X-Fp-Request-Id）
  Cap-->>UI: WebSocket 推送 session.updated
  SDK-->>Biz: 还原为业务预期的响应对象
```

## 6. 网络拓扑与部署形态

### 6.1 局域网模式（v1 默认）

```mermaid
flowchart LR
  subgraph 同一办公网/WiFi
    DEV[开发者电脑\nfetch-tools start :8200]
    PHONE[A 手机 扫码注册 → dev_a1]
    PAD[B 手机 手动注册 → 待确认 → 审批 active]
    BROWSER[浏览器打开看板\nhttp://电脑IP:8200]
  end
  DEV -->|HTTPS| CLOUD[(测试/开发环境 API)]
  PHONE -->|HTTP 注册+信封| DEV
  PAD -->|HTTP 注册+信封| DEV
```

- 平台默认监听 `0.0.0.0:8200`，CLI 启动时直接打印本机所有局域网 IP；
- 看板「注册中心」二维码内容本身就是指向平台的注册 URL，设备扫码即同时拿到**平台地址**与**长期注册码**，不需要手工填 IP；
- 不支持相机 / 扫码的环境（如纯 Web 端）走悬浮球手动录入平台地址注册，设备进入待确认；
- 设备与电脑同一网段即可，无需配系统代理，无需装证书。

### 6.2 单机模式

前端开发时平台与浏览器同机，平台地址用 `http://127.0.0.1:8200`，由 Vite/Webpack 插件预填，SDK 首次加载自动完成注册。

### 6.3 云端 / 测试机模式（v2 演进）

平台部署到一台公网测试机，注册链接换成域名地址，分布式团队共享同一个设备空间与看板。v1 协议不依赖局域网假设，届时再补管理 API 鉴权即可。

## 7. 技术选型总览

| 层 | 选型 | 理由 |
| --- | --- | --- |
| 平台运行时 | Node.js ≥ 20 LTS + TypeScript | 用户指定 Node 基线；原生 `fetch`/undici、流式 API 成熟 |
| HTTP 框架 | Fastify | 轻量、钩子机制清晰、内置 schema 校验；转发层用 undici 直连保证流式透传性能 |
| 实时推送 | `ws`（WebSocket） | 看板实时刷新；同时提供 SSE 兜底 |
| 设备 / Mock 持久化 | SQLite（`better-sqlite3`），安装失败降级 JSON 文件 | 数据量小、关系查询够用；原生依赖放 optionalDependencies |
| 会话存储 | 内存环形缓冲（唯一方案） | 调试数据无需持久化，重启清空，零 IO 开销 |
| 看板 | Vue 3 + Vite + Element Plus（技术栈无强约束，可换 React） | 构建产物为静态文件，随 npm 包内嵌发布；二维码用 `qrcode` |
| Web SDK | 原生 TS，零运行时依赖 | 体积敏感，拦截 `fetch` 与 `XMLHttpRequest`，自带悬浮球配置面板 |
| 构建插件 | Vite 插件 / Webpack 插件 | 自动注入 SDK 与平台地址，开发期零手工配置 |
| Android | Kotlin，OkHttp Interceptor 为主 | 覆盖绝大多数 Android 网络栈，Gradle 发布 |
| iOS | Swift，`URLProtocol` + SPM/CocoaPods | 系统原生拦截点，业务无感 |
| 工程组织 | pnpm monorepo | 协议类型在 `shared` 包单一来源，多端同步 |

## 8. 仓库结构规划

```
fetch-tools/
├── docs/                         # 本设计文档
├── packages/
│   ├── shared/                   # 协议常量、TS 类型、信封编解码（所有端的契约源）
│   ├── server/                   # 平台服务端（含看板 dist 托管），发布 @fetch-tools/fetchproxy-server
│   ├── sdk-web/                  # Web 核心 SDK（含悬浮球面板），发布 @fetch-tools/fetchproxy-sdk-web
│   ├── plugin-vite/              # Vite 插件，发布 @fetch-tools/fetchproxy-plugin-vite
│   ├── plugin-webpack/           # Webpack 插件，发布 @fetch-tools/fetchproxy-plugin-webpack
│   └── dashboard/                # Vue3 看板（注册中心/设备/Mock/会话），构建产物拷贝进 server
├── native/
│   ├── android/                  # Android SDK（独立 Gradle 发布，后续可拆仓）
│   └── ios/                      # iOS SDK（SPM / Pod，后续可拆仓）
├── examples/                     # 各端接入示例工程
└── package.json                  # pnpm workspace
```

## 9. 关键设计原则

1. **协议先行**：`packages/shared` 是唯一契约源，Proto 版本号写进每个请求，服务端按版本兼容；
2. **设备是唯一身份维度**：不引入项目 / appId 概念，App 信息作为设备注册时上报的属性，用于看板分组与筛选；
3. **持久化与内存分层**：设备、Mock 规则等需要跨重启保留的数据进 SQLite / JSON 文件；Session 只进内存环形缓冲，重启即清空；
4. **转发是字节透传，记录是旁路副本**：请求体 / 响应体的转发始终用流式管道，不因落内存副本而缓冲整包；副本受大小上限与脱敏规则约束；
5. **SDK 默认安全降级**：平台不可达时自动直连，抓包工具不能变成开发阻塞点；
6. **入网两条路都要通**：扫码（零录入、长期注册码）为主、手动录入平台地址（悬浮球 / 调试面板）为兜底，手动设备审批后才放行；
7. **调试工具自觉**：所有包在 README 与启动日志显著标注「仅限开发 / 测试环境」，服务端默认只监听内网。

# 03 · 平台服务端设计（Node.js · npm 包 @fetch-tools/fetchproxy-server（CLI 命令 fetch-tools））

## 1. 定位与交付物

npm 包 `@fetch-tools/fetchproxy-server`（安装后提供 `fetch-tools` CLI），一条命令启动，提供：

1. 设备注册、审批、心跳与设备管理（长期注册码 / 二维码 / 批量删除 / 一键清空）；
2. Mock 规则的平台侧编辑、启停与命中引擎；
3. 信封请求接收与真实目标转发（Relay Engine）；
4. 会话内存存储与查询 API（重启清空）；
5. WebSocket 看板实时事件；
6. 内置 Web 看板（注册中心 / 设备管理 / Mock 管理 / 实时会话）。

运行基线：**Node.js ≥ 14.17.0**（推荐 18 / 20 / 22 LTS）。转发使用 `node:http`/`node:https` 内置模块实现，不依赖全局 `fetch`，并内置 gzip/deflate/br 透明解压与 5 跳重定向跟随。

## 2. 存储分层（已确认）

| 数据 | 存储 | 重启行为 |
| --- | --- | --- |
| 设备档案、设备令牌、注册码、Mock 规则、平台配置 | **SQLite**（`better-sqlite3`，optionalDependencies 动态加载） | 持久保留 |
| SQLite 不可用（原生模块安装失败） | 降级 **JSON 文件**（`.fetch-tools/state.json`） | 持久保留 |
| Session 抓包会话 | **内存环形缓冲**（唯一方案，默认上限 5000 条） | 重启清空 |

```mermaid
flowchart TB
  subgraph Persistent[持久层 重启保留]
    DB[(SQLite\nbetter-sqlite3)]
    JSON[JSON 文件兜底\n.fetch-tools/state.json]
  end
  subgraph Volatile[内存层 重启清空]
    MEM[SessionRingBuffer\n默认 5000 条]
  end
  REG[注册服务] --> DB
  MOCK[Mock 引擎] --> DB
  RELAY[Relay Engine] --> MEM
  DB -.加载失败.-> JSON
```

## 3. 模块架构

```mermaid
flowchart TB
  HTTP[Fastify HTTP 入口] --> CORS[CORS / 预检]
  CORS --> REGPAGE[注册页 /register]
  CORS --> REG[Registration Service]
  CORS --> DAUTH[设备状态/令牌校验]
  DAUTH --> RELAY[Relay Engine]
  RELAY --> MOCK[Mock Engine 规则匹配]
  MOCK -->|未命中| POOL[fetch/undici → 真实目标]
  MOCK -->|命中| MRESP[构造 Mock 响应]
  RELAY --> ENC[信封编解码 shared]
  RELAY --> GUARD[目标守卫 SSRF 防护]
  RELAY --> MEM[SessionRingBuffer 内存]
  REG --> PDB[(PersistentStore\nSQLite / JSON)]
  MOCK --> PDB
  API[REST API] --> PDB
  API --> MEM
  HUB[EventHub / WebSocket] <-.事件.- RELAY
  HUB <-.事件.- REG
  HTTP --> API
  HTTP --> STATIC[看板静态资源 public]
```

## 4. Mock 引擎与规则管理（优先级提前，随 M1 交付）

### 4.1 规则模型

```ts
interface MockRule {
  id: string;                       // mrk_xxxx
  name: string;
  enabled: boolean;                 // 看板一键启停
  scope: 'global' | 'app' | 'device';
  appName?: string;                 // scope=app 时匹配设备注册的 app.name
  deviceId?: string;                // scope=device 时指定设备
  match: {
    method?: string;                // 不填 = 任意方法
    urlPattern: string;             // 通配符，如 **/v1/orders/*
    query?: Record<string, string>; // 可选 query 全等匹配
  };
  response: {
    status: number;                 // 默认 200
    headers: Record<string, string>;
    body: string;                   // 文本/JSON 字符串
    delayMs?: number;               // 模拟延迟，默认 0
  };
  hitCount: number;
  lastHitAt?: number;
  createdAt: number;
  updatedAt: number;
}
```

### 4.2 匹配流程

1. 设备校验通过、信封解码后、发起真实请求前执行；
2. 按 `device → app → global` 顺序取启用规则，同 scope 内按 `updatedAt` 新者优先，首个命中即返回；
3. URL 匹配用通配符（`*` 任意字符、`**` 跨路径段），method 不填视为通配；
4. 命中后按 `delayMs` 延迟，返回规则响应，追加 `X-Fp-Mocked: true`，Session 记录 `mocked=true`、`mockRuleId`；
5. 看板 Mock 管理页：新建 / 编辑 / 启停 / 删除 / 命中次数与最近命中时间 / 按设备与 App 筛选。

## 5. Relay Engine 处理流程

```mermaid
sequenceDiagram
  participant SDK
  participant IN as Ingress
  participant DS as PersistentStore
  participant M as Mock Engine
  participant U as fetch/undici
  participant T as 真实目标
  participant MB as SessionRingBuffer
  participant W as EventHub

  SDK->>IN: 信封请求（X-Fp-Device-Id/Token）
  IN->>DS: 校验设备存在、令牌、状态
  DS-->>IN: pending → DEVICE_PENDING；disabled → DEVICE_DISABLED
  IN->>IN: 解码信封，schema 校验，创建 Session（内存）
  IN->>M: 匹配 Mock 规则
  alt 命中
    M-->>SDK: 规则响应（X-Fp-Mocked: true）
  else 未命中
    IN->>U: 按信封构造真实请求
    U->>T: HTTPS/HTTP 转发
    T-->>U: 响应
    U-->>IN: 状态码 / 头 / body
  end
  IN->>MB: 补全会话（响应、耗时、大小、mocked 标记）
  IN->>W: 推送 session.updated
  IN-->>SDK: 回传（追加 X-Fp-* 头）
```

实现约定：

- Fastify 注册通配 content-type parser，原始 body 以 `Buffer` 接收，保证字节透传；
- hop-by-hop 头剔除；头名小写归一；`set-cookie` 保留数组形态；
- 重定向最多 5 跳并记录 `redirectChain`；网络错误归一化为协议错误码；
- v1 响应体先缓冲（M2 升级 stream pipe 双分流与 SSE 增量落库）；
- 目标守卫：协议仅允许 http/https，默认封禁私网保留地址与云元数据地址（169.254.169.254 等），支持域名黑白名单。

## 6. 数据模型

### 6.1 Device（持久化）

```ts
interface Device {
  deviceId: string;            // dev_xxxx
  deviceToken: string;         // dtk_xxxx（内网工具，本地库明文存储）
  clientId: string;            // 幂等键
  name: string;                // 默认「机型 · App名」，可编辑
  remark?: string;
  tags: string[];
  status: 'pending' | 'active' | 'disabled';
  registerSource: 'qrcode' | 'manual' | 'deeplink';
  app: { name: string; bundleId?: string; version?: string; platform: string };
  fingerprint: { os?: string; deviceModel?: string; userAgent?: string; screen?: string };
  platform: string;
  lastSeenAt: number;
  registeredAt: number;
}
```

在线判定：`lastSeenAt` 距当前 ≤ 90s。

### 6.2 Session（内存）

```ts
interface Session {
  id: string;                  // = X-Fp-Request-Id
  deviceId: string;
  method: string; url: string; host: string; path: string;
  query: Record<string, string | string[]>;
  requestHeaders: Record<string, string | string[]>;
  requestBody: StoredBody;
  requestSize: number;
  status: number | null;
  responseHeaders: Record<string, string | string[]>;
  responseBody: StoredBody;
  responseSize: number;
  mocked: boolean; mockRuleId?: string;
  errorCode?: string; errorMessage?: string;
  timing: { clientTs: number; serverRecvAt: number; targetStartAt: number; targetEndAt: number; durationMs: number; ttfbMs: number };
  redirectChain: { url: string; status: number }[];
  client: Record<string, string | undefined>;
  tags: Record<string, string>;
  createdAt: number; updatedAt: number;
}
```

### 6.3 RegisterCode（持久化，单活动码）

`{ code: string; createdAt: number; revoked: boolean }` —— 长期有效，看板可作废重新生成。

## 7. HTTP API

管理 API v1 **不做鉴权**（内网信任网络；云端形态再补 token）。

### 7.1 协议与转发

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| ANY | `/proxy/*` | 转发入口（通配路径，拼上目标 host 与原始 path，便于端上辨认） |
| ANY | `/capture/v1/relay` | 历史固定转发入口，与 `/proxy/*` 同一处理函数，兼容旧 SDK |
| GET | `/capture/version` | 协议与服务端版本 |
| GET | `/capture/health` | 健康检查 |
| GET | `/register` | 托管注册页 |

### 7.2 设备

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET / POST | `/api/devices/register-code` | 查看当前注册码 / 作废并重新生成 |
| POST | `/api/devices/register` | 注册（带 code → active，不带 → pending） |
| POST | `/api/devices/heartbeat` | 心跳与配置下发 |
| GET | `/api/devices` | 列表，参数 keyword/platform/status/appName/online |
| GET | `/api/devices/:deviceId` | 详情 |
| PATCH | `/api/devices/:deviceId` | 改名、备注、标签、状态（审批/禁用） |
| DELETE | `/api/devices/:deviceId` | 删除单台（其内存会话随之过滤不可见） |
| POST | `/api/devices/batch-delete` | body `{ "ids": [...] }` 批量删除 |
| POST | `/api/devices/clear` | 一键删除所有设备 |

### 7.3 Mock 规则

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/mock-rules` | 列表（可按 deviceId/appName 过滤） |
| POST | `/api/mock-rules` | 新建 |
| PATCH | `/api/mock-rules/:id` | 编辑 |
| POST | `/api/mock-rules/:id/toggle` | 启停 |
| DELETE | `/api/mock-rules/:id` | 删除 |

### 7.4 会话

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/sessions` | 分页：deviceId/method/host/status/keyword/streaming/from/to/page/pageSize/sort |
| GET | `/api/sessions/:rid` | 详情 |
| DELETE | `/api/sessions` | 清空内存会话（可带 deviceId） |
| POST | `/api/sessions/:rid/replay` | 重放（M2） |
| GET | `/api/export.har` | HAR 导出（M2） |

## 8. WebSocket 与看板

- `ws://<host>:8200/ws`，事件：`device.registered`、`device.updated`、`session.created`、`session.updated`、`session.error`、`mock-rule.updated`；
- 30s ping，断线指数退避；SSE 兜底 `GET /api/events`（M2）；
- 看板为 `packages/server/public` 下的静态 SPA（v1 原生 HTML/CSS/JS，零构建依赖；后续可迁 Vue3），页面：

| 页面 | 功能 |
| --- | --- |
| 注册中心 | 当前长期注册码、二维码（`qrcode` 服务端生成 dataURL）、复制注册链接、重新生成；待确认设备置顶审批 |
| 设备管理 | 在线状态、平台、App 名、机型、行内改名、标签、禁用、单删、勾选批量删除、一键清空 |
| Mock 管理 | 规则 CRUD、启停、scope 选择、通配符测试、命中统计 |
| 实时会话 | 设备筛选器、方法/域名/状态/耗时/大小列、关键字过滤、实时/暂停、Mock 会话特殊标记、详情弹窗（请求/响应头、body、JSON 树） |

## 9. 配置与 CLI

`fetch-tools.config.js`（可选）：

```js
export default {
  port: 8200,
  host: '0.0.0.0',
  dataDir: '.fetch-tools',                 // SQLite/JSON 与持久数据目录
  session: { maxSessions: 5000, maxBodySize: 1048576 },
  registration: { manualRegister: true }, // 关闭后只允许注册码入网
  defaults: { targetAllowlist: [], targetBlocklist: [], rateLimitPerMinute: 600, timeoutMs: 30000 },
  maskRules: { fields: ['password', 'token', 'authorization', 'secret', 'idCard', 'bankCard'], regexes: [] },
};
```

```bash
fetch-tools start [--port 8200] [--host 0.0.0.0] [--config ./fetch-tools.config.js]
fetch-tools device list [--status pending|active|disabled]
fetch-tools device approve <deviceId>
fetch-tools device disable <deviceId>
fetch-tools device remove <deviceId>
fetch-tools qrcode
```

启动输出：监听地址、全部局域网 IP、看板地址、注册页 URL 与当前注册码、Node 版本与端口自检。

## 10. npm 包结构

```
fetch-tools/
├── bin/fetch-tools.js   # 引用 dist/cli.js
├── dist/                # esbuild 构建产物（语法基线 ES2017，node14 可直接运行），npm 包只发布 dist
├── public/              # 看板与注册页
└── package.json         # bin: fetch-tools；engines node>=14.17.0；better-sqlite3 在 optionalDependencies
```

发版走仓库内 `scripts/publish` 工具链（见 `docs/07-publish.md`）；`shared` 协议包版本与 Proto 版本对应。

## 11. 可靠性要点

- 转发异常归一化错误码，Fastify `onError` 兜底 `CAP_INTERNAL`；
- 持久层写入失败不阻塞转发（错误落日志，会话仍进内存）；
- SIGTERM 优雅退出：停接收、等在途请求（上限 10s）、关闭 SQLite；
- 性能目标：M1 单机 100 并发会话无压力，M2 压测 P95 额外耗时 < 5ms。

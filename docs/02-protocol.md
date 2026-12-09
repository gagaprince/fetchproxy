# 02 · 通信协议 Proto v1（上报端 ↔ 平台端）

> 所有 SDK 与平台服务端之间的唯一契约。协议常量、信封编解码、TS/JS 类型统一定义在 `packages/shared`，各端不得各自魔改。

## 1. 设计原则

1. **设备身份前置**：转发请求之前，SDK 必须先完成注册，拿到 `deviceId` + `deviceToken` 并持久化；
2. **审批后才放行**：扫码注册（携带有效注册码）设备为 `active`；手动注册设备为 `pending`，审批前转发请求会被平台拒绝；
3. **方法与字节保持原样**：SDK 发往平台的 HTTP 方法、请求体与原始业务请求一致，平台做字节级透传；
4. **元信息全部进信封**：真实 URL、原始头部等通过 base64url 编码的 JSON 信封头传递，规避浏览器 forbidden header 限制；
5. **响应尽量原样**：状态码、响应头、响应体与真实目标一致，仅追加少量 `X-Fp-*` 元信息头；Mock 响应同样走信封语义；
6. **显式版本号**：每个请求带协议版本，不兼容升级走新版本号路径。

## 2. 基础约定

| 项 | 值 |
| --- | --- |
| 设备注册 | `POST /api/devices/register`、`POST /api/devices/heartbeat` |
| 转发入口 | `http://<platform-host>:8200/proxy/<目标host><原path>?<原query>`（通配路由；旧路径 `/capture/v1/relay` 服务端持续兼容） |
| 注册落地页 | `GET /register?code=<注册码>`（平台托管 H5 页，二维码指向此 URL） |
| 协议版本头 | `X-Fp-Version: 1` |
| 字符编码 | 信封 base64url（无填充）；业务体保持原始字节，不做编码转换 |
| 传输 | v1 仅处理 HTTP/HTTPS 业务流量（不抓 WebSocket）；SDK ↔ 平台为内网明文 HTTP，平台 ↔ 目标由服务端发起 HTTPS |
| 超时 | 平台默认 30s，超时返回 `504` |

## 3. 设备注册协议

### 3.1 两条入网路径

| 路径 | 适用端 | 设备状态 | 过程 |
| --- | --- | --- | --- |
| 扫码注册 | 移动端 / 可扫码容器 | `active` 直接放行 | 看板取长期注册码生成二维码 → 设备扫码得到平台地址 + 注册码 → 调注册接口 |
| 手动注册 | Web、模拟器、无相机环境 | `pending`，看板审批后 `active` | 悬浮球 / 调试面板录入平台地址 → 调注册接口（不带 code） |

### 3.2 注册码与二维码

- 注册码**长期有效、不设过期时间、不限使用次数**，直到在看板手动作废 / 重新生成；
- 看板「注册中心」展示当前注册码与二维码，二维码内容为平台托管 URL：

```
http://192.168.1.20:8200/register?code=rc_8f3a217e9c4d
```

- URL 指向平台自身，**平台地址隐含在链接里**，设备扫码即知道往哪里发请求；
- 原生 App 注册自定义 URL Scheme：`fetch-tools://register?platform=<urlencoded平台地址>&code=rc_xxx`，承接系统相机 / 浏览器跳转；不支持 Scheme 时用 App 内扫码解析同一 URL；
- 注册页同时提供平台地址与注册码纯文本，作为扫码不可用时的兜底录入信息。

### 3.3 注册接口

`POST /api/devices/register`

```json
{
  "code": "rc_8f3a217e9c4d",
  "clientId": "c7f1a9e2-3b4d-4e6f-8a2b-1d2c3e4f5a6b",
  "app": { "name": "商城App", "bundleId": "com.example.shop", "version": "1.4.0", "platform": "android" },
  "fingerprint": { "os": "Android 14", "deviceModel": "Pixel 8", "userAgent": "okhttp/4.12.0", "screen": "1080x2400" }
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `code` | 否 | 长期注册码；携带且有效 → `active`；省略 → `pending`；错误 → `REGISTER_CODE_INVALID` |
| `clientId` | 是 | SDK 首次启动生成并持久化的 UUID，幂等键：同一 clientId 重复注册返回同一设备 |
| `app.name` / `app.platform` | 是 | 应用名与平台（web/android/ios/node）；bundleId、version 可选 |
| `fingerprint` | 是 | 系统、机型、UA、分辨率等，用于看板展示与人工区分同型号设备 |

响应：

```json
{
  "deviceId": "dev_2f9c01",
  "deviceToken": "dtk_7a6b5c4d3e2f1009",
  "name": "Pixel 8 · 商城App",
  "status": "active",
  "config": {
    "maxBodySize": 1048576,
    "timeoutMs": 30000,
    "maskRules": { "fields": ["password", "token", "authorization", "secret", "idCard", "bankCard"], "regexes": [] }
  }
}
```

| status | 含义 | 转发权限 |
| --- | --- | --- |
| `active` | 扫码注册或已审批 | 正常转发 |
| `pending` | 手动注册待审批 | 转发拒绝，返回 `DEVICE_PENDING` |
| `disabled` | 看板禁用 | 转发拒绝，返回 `DEVICE_DISABLED` |

### 3.4 心跳接口

`POST /api/devices/heartbeat`，携带 `X-Fp-Device-Id` + `X-Fp-Device-Token`，body 为最新指纹（可选）。

- SDK 启动调用一次，之后每 60s 一次；平台刷新 `lastSeenAt` 并回传最新配置（含 Mock 开关状态等）；
- 返回 `401 DEVICE_TOKEN_INVALID` 时，SDK 清空本地身份重新注册；
- 转发请求本身也刷新 `lastSeenAt`，心跳只用于在线状态与配置下发。

### 3.5 本地持久化身份

各端持久化同一份对象（App 沙箱隔离，天然实现「同机不同 App 标识不同」）：

```json
{ "platform": "http://192.168.1.20:8200", "clientId": "c7f1a9e2-...", "deviceId": "dev_2f9c01", "deviceToken": "dtk_7a6b...", "registeredAt": 1733640000000 }
```

卸载重装 / 清缓存丢失身份即按新设备重新注册，平台不做合并，靠看板批量删除 / 一键清空清理。

## 4. 转发请求协议

### 4.0 请求路径（通配 path）

SDK 不把所有请求打到同一个固定路径，而是按真实目标拼接通配路径，方便在端上 Network 面板直接分辨接口：

```
http://<platform-host>:8200/proxy/<目标 host（含端口）><原始 path><原始 query>
```

示例：业务请求 `POST https://api.example.com/v1/orders?from=h5`，SDK 实际发往
`POST http://192.168.1.20:8200/proxy/api.example.com/v1/orders?from=h5`。

- 路径仅用于可读性，真实目标 URL 仍以信封（4.2）中的 `url` 字段为唯一准绳；
- 路径中的非 ASCII 字符按 UTF-8 百分号编码，已编码字符不做二次编码；
- 平台对 `/proxy/*` 与历史固定入口 `/capture/v1/relay` 注册同一处理函数，旧版本 SDK 不受影响。

### 4.1 信封请求 HTTP 头

| Header | 必填 | 说明 |
| --- | --- | --- |
| `X-Fp-Version` | 是 | 固定 `1` |
| `X-Fp-Device-Id` | 是 | 注册返回的设备 ID |
| `X-Fp-Device-Token` | 是 | 注册返回的设备令牌 |
| `X-Fp-Request-Id` | 是 | SDK 生成的 UUID v4，单次请求全局唯一 |
| `X-Fp-Envelope` | 是 | base64url 编码的信封 JSON，结构见 4.2 |
| `Content-Type` | 是* | 与原始请求一致；`multipart` 保留原始 boundary；GET 无体省略 |

> 命名说明：产品与 npm 包已更名为 FetchTools（`@fetch-tools/fetchproxy-*`），但线路协议头前缀 `X-Fp-*` 属于跨端稳定契约、不占用 npm 命名，保持不变以避免协议层面的无谓变更；新端接入仍按上表实现。

### 4.2 信封（Envelope）结构

```json
{
  "v": 1,
  "rid": "8b4f2c1e-7d3a-4f9b-b6e2-9a1c0d4e5f60",
  "deviceId": "dev_2f9c01",
  "method": "POST",
  "url": "https://api.example.com/v1/orders?from=h5",
  "headers": { "Authorization": "Bearer eyJhbGci...", "Content-Type": "application/json", "X-Trace-Id": ["trace-1", "trace-2"] },
  "cookies": "sid=abc; theme=dark",
  "bodyMeta": { "type": "json", "truncated": false, "fields": [] },
  "client": { "sdk": "sdk-web", "sdkVersion": "1.0.0", "platform": "web", "os": "iOS 17.2 / Safari", "device": "iPhone 15", "page": "https://dev.example.com/order", "ts": 1733640000000 },
  "tags": { "bizModule": "order" }
}
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `v` / `rid` / `deviceId` | 是 | 协议版本、请求 ID（与传输头一致，冗余便于日志）、设备 ID |
| `method` | 是 | `GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS` |
| `url` | 是 | 完整原始 URL（含 query；hash 不到达网络层，不上报） |
| `headers` | 是 | SDK 观测到的业务请求头快照，单值字符串 / 多值数组，头名平台统一小写存储；**仅用于 body 类型识别等元信息与版本兼容，不作为转发权威**，平台转发一律以 relay 请求实际收到的传输头为准（见 4.4） |
| `cookies` | 否 | 也可直接放 `headers.cookie`，二选一禁止重复 |
| `bodyMeta.type` | 是 | `none` / `json` / `text` / `form` / `multipart` / `binary` |
| `bodyMeta.truncated` | 是 | 落内存副本是否被截断（转发永远全量） |
| `bodyMeta.fields` | 条件 | multipart 各 part 的字段名、文件名、content-type、大小 |
| `client` | 是 | SDK 与设备运行时实时快照；`client.ts` 为发起毫秒时间戳 |
| `tags` | 否 | 业务自定义标签 |

### 4.3 请求体规则

| 场景 | 转发行为 | 内存副本 |
| --- | --- | --- |
| JSON / 文本 / 表单 | 原始字节转发 | UTF-8 解码存储，默认上限 1MB |
| `multipart/form-data` | 原样字节转发，boundary 不变 | 解析字段结构存元信息，文件部分截断标记 |
| 二进制 | 原始字节转发 | base64 存储，超 1MB 截断并标记 |
| 无体（GET 等） | 不发 body | `bodyMeta.type = "none"` |

### 4.4 转发请求头规则

平台转发给真实目标的请求头，**一律以 relay 请求实际收到的传输头为准**，而不是信封内的 `headers` 快照。原因：relay 请求与业务直连请求经过同一个端上运行时网络层（微信 / UniApp / Taro / 浏览器），运行时对 header 的自动补全（`content-type`、`user-agent` 等）、保留头禁止项（小程序 `Referer` / `User-Agent` 业务不可设置）、大小写规范化，两者结果完全一致；信封快照无法表达这些运行时行为，业务设置了但被运行时拒绝的头在直连时同样发不出去。

转发前只剔除三类头：

| 类别 | 示例 | 剔除原因 |
| --- | --- | --- |
| 平台协议头 | 全部 `X-Fp-*`（含 `X-Fp-Envelope`） | 仅用于端 ↔ 平台通信，目标服务不应感知 |
| hop-by-hop 传输头 | `Host`、`Content-Length`、`Connection`、`Transfer-Encoding`、`Keep-Alive`、`Upgrade`、`Proxy-*` | 由平台到目标的新连接自行协商 |
| 连接上下文头 | `Referer`、`Cookie`、`Cookie2` | 它们描述的是「端 → 平台」这段连接（小程序里是开发者工具 / 容器页面地址、平台域 cookie），转发给目标会语义错误 |

其余头（含运行时自动注入的 `content-type`、`user-agent`、`accept*` 与全部业务自定义头）原样转发；头名统一小写、非字符串值统一字符串化。看板 Session 中记录的 `requestHeaders` 与真实目标实际收到的头一致。

## 5. 转发响应协议

### 5.1 正常响应

状态码、响应体与真实目标一致；剔除 hop-by-hop 头（`Connection`、`Keep-Alive`、`Transfer-Encoding`、`Upgrade`、`Proxy-*`、`Content-Length`），追加：

| Header | 说明 |
| --- | --- |
| `X-Fp-Request-Id` | 回显请求 ID |
| `X-Fp-Device-Id` | 回显设备 ID |
| `X-Fp-Duration-Ms` | 平台到目标往返耗时（毫秒） |
| `X-Fp-Mocked` | `true` 表示该响应来自平台 Mock，未触达真实服务；正常转发无此头 |

落内存副本统一解压存储，保证看板直接可读。

### 5.2 Mock 响应

平台在转发前进行 Mock 规则匹配（规则模型与管理 API 见 [03-server.md](./03-server.md)）。命中后：

- 不发起任何到真实目标的请求，直接按规则构造响应（状态码 / 头 / body / 延迟）；
- 响应带 `X-Fp-Mocked: true`；
- 仍生成完整 Session，`mocked=true` 并记录命中的 `mockRuleId`，看板与真实会话一样可查；
- 规则命中计数 +1，更新 `lastHitAt`。

### 5.3 平台错误响应

平台自身问题统一格式（目标的 4xx/5xx 属正常响应，原样回传）：

```json
{ "error": { "code": "TARGET_UNREACHABLE", "message": "connect ECONNREFUSED 10.0.0.5:443", "requestId": "8b4f2c1e-...", "deviceId": "dev_2f9c01" } }
```

| HTTP | code | 场景 | SDK 动作 |
| --- | --- | --- | --- |
| 400 | `ENVELOPE_INVALID` | 信封解析失败 / 字段缺失 | 记录错误，降级直连 |
| 400 | `REGISTER_CODE_INVALID` | 注册码错误 / 已作废 | 提示改用手动注册 |
| 401 | `DEVICE_TOKEN_INVALID` | 令牌错误 / 已重置 | 清空身份重新注册 |
| 403 | `DEVICE_PENDING` | 设备待审批 | 面板提示等待审批，期间直连 |
| 403 | `DEVICE_DISABLED` | 设备被禁用 | 不重试不降级，面板提示 |
| 403 | `TARGET_BLOCKED` | 命中域名黑名单 / SSRF 防护 | 不重试，看板留痕 |
| 404 | `DEVICE_NOT_FOUND` | deviceId 不存在 | 重新注册 |
| 426 | `VERSION_UNSUPPORTED` | 协议版本不支持 | 提示升级 SDK |
| 429 | `RATE_LIMITED` | 超出设备速率限制 | 退避重试一次后降级 |
| 502 | `TARGET_UNREACHABLE` | 目标连接 / DNS 失败 | 降级直连 |
| 504 | `TARGET_TIMEOUT` | 目标超时 | 降级直连 |
| 500 | `CAP_INTERNAL` | 平台内部异常 | 降级直连 |

平台错误同样生成一条 `error` 状态 Session（设备可识别时）。

### 5.4 CORS

平台对 `/capture/*` 与 `/api/devices/*` 全局注入：

```
Access-Control-Allow-Origin: <回显 Origin，无则 *>
Access-Control-Allow-Methods: GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS
Access-Control-Allow-Headers: Content-Type, Authorization, X-Fp-Version, X-Fp-Device-Id, X-Fp-Device-Token, X-Fp-Request-Id, X-Fp-Envelope
Access-Control-Max-Age: 86400
```

`OPTIONS` 预检直接返回 `204`。

## 6. 重定向与流式

| 场景 | v1 行为 |
| --- | --- |
| 301/302/307/308 | 平台自动跟随（最多 5 跳），Session 记录 `redirectChain` |
| SSE / chunked 大流 | v1 先缓冲转发（M2 优化为流式 pipe + 事件环形缓冲） |
| WebSocket | 不支持，不在 v1 范围 |

## 7. 脱敏规则

- 平台全局配置，注册 / 心跳响应下发，SDK 缓存；
- 命中字段仅**内存副本**替换为 `"***"`，转发数据原样；
- 默认规则：`password`、`passwd`、`token`、`authorization`、`secret`、`idCard`、`bankCard`。

## 8. 完整报文示例

业务请求：

```http
POST https://api.example.com/v1/orders?from=h5 HTTP/1.1
Authorization: Bearer eyJhbGci...
Content-Type: application/json

{"skuId":1001,"amount":2}
```

SDK 发往平台：

```http
POST http://192.168.1.20:8200/proxy/api.example.com/v1/orders?from=h5 HTTP/1.1
X-Fp-Version: 1
X-Fp-Device-Id: dev_2f9c01
X-Fp-Device-Token: dtk_7a6b5c4d3e2f1009
X-Fp-Request-Id: 8b4f2c1e-7d3a-4f9b-b6e2-9a1c0d4e5f60
X-Fp-Envelope: eyJ2IjoxLCJyaWQiOiI4YjRmMmMxZS03ZDNhLTRmOWItYjZlMi05YTFjMGQ0ZTVmNjAiLCJkZXZpY2VJZCI6ImRldl8yZjljMDEiLCJtZXRob2QiOiJQT1NUIiwidXJsIjoiaHR0cHM6Ly9hcGkuZXhhbXBsZS5jb20vdjEvb3JkZXJzP2Zyb209aDUifQ
Content-Type: application/json

{"skuId":1001,"amount":2}
```

平台回传：

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Fp-Request-Id: 8b4f2c1e-7d3a-4f9b-b6e2-9a1c0d4e5f60
X-Fp-Device-Id: dev_2f9c01
X-Fp-Duration-Ms: 86

{"code":0,"data":{"orderId":"O20261208001"}}
```

## 9. 版本策略

- `GET /capture/version` 返回 `{ "current": 1, "minSupported": 1, "server": "x.y.z" }`；
- 新增可选字段不改版本；删除字段、改语义、换路径递增 `X-Fp-Version`，服务端并行兼容一个大版本。

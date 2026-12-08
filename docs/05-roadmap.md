# 05 · 里程碑、风险与决策记录

## 1. 已确认决策（Review 结论）

| # | 决策点 | 结论 |
| --- | --- | --- |
| 1 | 身份维度 | 去掉 appId / 项目，设备为唯一身份维度；同机不同 App 靠沙箱隔离自然区分 |
| 2 | 待确认设备权限 | `pending` 设备**禁止转发**，看板审批为 `active` 后才放行（`DEVICE_PENDING` 403） |
| 3 | 注册码策略 | **长期有效、不限次数**，看板可手动作废 / 重新生成 |
| 4 | URL Scheme | 采用 `fetch-tools://` |
| 5 | 重装 App | 不做设备合并，重装即重新注册；看板支持单删、批量删除、一键清空所有设备 |
| 6 | 存储分层 | 设备 / 注册码 / Mock 规则等持久数据 → SQLite，原生模块不可用时降级 JSON 文件；**Session 只存内存环形缓冲，重启清空** |
| 7 | 手动注册 | 默认开启（照顾无相机的 Web 端），可配置关闭只允许扫码 |
| 8 | 项目命名 | **FetchTools**；npm 包 `fetch-tools`，SDK 包 `@fetch-tools/fetchproxy-*`；协议头统一 `X-Fp-*` |
| 9 | Node 基线 | ≥ 20 LTS |
| 10 | 看板技术栈 | 无强约束，v1 用原生 HTML/CSS/JS 静态 SPA 降低工具链成本，后续可迁 Vue3 |
| 11 | 管理 API 鉴权 | v1 不鉴权（内网信任网络），云端形态再补 |
| 12 | Mock | 权重提前，**随 M1 交付平台侧 Mock 编辑管理与命中引擎** |
| 13 | WebSocket | 暂不支持，v1 只处理 HTTP/HTTPS |
| 14 | 仓库形态 | 单仓 monorepo（`packages/` + `native/`），无异议 |

## 2. 里程碑

| 里程碑 | 周期（人日，估） | 交付物 | 验收标准 |
| --- | --- | --- | --- |
| M1 注册 + 转发 + Mock 闭环（Web） | 12 | shared 协议包、注册服务（长期注册码/二维码/手动注册/审批/心跳）、Relay Engine、内存会话、SQLite/JSON 持久层、Mock 引擎与管理 API、sdk-web 悬浮球、静态看板（注册/设备/Mock/会话四页）、CLI、Vite 插件 | 示例工程悬浮球注册 → 看板审批 → fetch/XHR 按设备归类展示；Mock 规则命中返回模拟响应并标记；关平台后业务自动直连 |
| M2 平台能力补齐 | 8 | SQLite 打磨、设备批量运维、重放、HAR 导出、脱敏、流式/SSE 优化、Webpack 插件、SSE 兜底 | Cookie 鉴权工程 proxy 模式完整抓包；压测 P95 额外耗时 < 5ms |
| M3 移动端双端 | 10 | Android（OkHttp + 调试面板 + Scheme）、iOS（URLProtocol + 面板 + Scheme）、注册页 H5、双端 demo | 两台无证书手机，一台扫码、一台手动注册审批后抓 HTTPS、multipart、Mock 均正常 |
| M4 进阶 | 按需 | 云端部署鉴权、Node/小程序 SDK、断点改包、Flutter/RN | 按实际需求排期 |

## 3. 测试策略

| 层 | 手段 |
| --- | --- |
| 协议一致性 | shared 包 conformance 用例（注册幂等、注册码、信封编解码、错误码、CORS、Mock 命中），各端移植 |
| 服务端 | Node 内置 test runner + Fastify inject；mock 目标服务覆盖超时、重定向、大响应、压缩、pending/disabled 设备分支 |
| SDK Web | Playwright 覆盖悬浮球注册、审批轮询、fetch/XHR/FormData、Mock、降级、restore、生产构建零残留 |
| 移动端 | MockWebServer / URLProtocol 单测 + 示例 App UITest |
| E2E | examples 每端一个 demo，冒烟脚本校验两台设备会话按 deviceId 分别可查 |

## 4. 风险清单

| # | 风险 | 应对 |
| --- | --- | --- |
| R1 | 浏览器禁带 Cookie / forbidden 头 | Vite/Webpack proxy 模式 Node 侧补头；纯注入模式文档标注边界 |
| R2 | WKWebView 拦截限制 | `WKUserScript` 注入 sdk-web，JS 层拦截 |
| R3 | 开放代理 / SSRF | 默认内网监听；目标守卫封禁私网/元数据地址；设备令牌；可关闭手动注册 |
| R4 | 大 body 内存压力 | v1 缓冲加 1MB 副本上限；M2 升级 stream pipe 双分流 |
| R5 | 一次性流无法降级重发 | 小 body 预读克隆；大流接受与直连一致的失败语义 |
| R6 | better-sqlite3 安装失败 | optionalDependencies + 动态加载，自动降级 JSON 文件并在启动日志提示 |
| R7 | iOS 局域网授权 / Android cleartext | 分平台配置模板，debug/release 源集隔离 |
| R8 | 协议改动牵动多端 | M1 冻结 Proto v1；版本号 + 服务端兼容一个大版本；shared 单一契约源 |
| R9 | 非标准网络栈（Cronet/raw socket） | 明确能力边界，不属本工具目标 |
| R10 | 办公网他人手动注册 | 手动设备进 pending 不审批即无法转发；可关闭手动注册；批量清理 |
| R11 | 开发机 IP 变化（DHCP） | 悬浮球 / 调试面板可改平台地址重注册；CLI 打印全部局域网 IP；二维码始终基于最新地址 |
| R12 | Mock 规则误伤真实接口 | 规则默认 enabled=false 需手动启用；scope 优先 device → app → global；命中计数与 `X-Fp-Mocked` 头可观测；会话明确标记 |

## 5. Review Checklist（已随决策关闭）

- [x] 设备维度身份模型与沙箱机制
- [x] 扫码 / 手动两条入网路径与 pending 审批
- [x] 长期注册码与 `fetch-tools://` Scheme
- [x] 存储分层（SQLite/JSON 持久 + 内存会话）
- [x] Mock 提前到 M1 且平台可编辑管理
- [x] 命名、Node 基线、无鉴权、仅 HTTP、monorepo 形态

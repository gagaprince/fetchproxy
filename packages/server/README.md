# @fetch-tools/fetchproxy-server

FetchTools 抓包平台服务端：接收 SDK 上报、透传真实请求、记录完整会话、管理 Mock 规则，并内置 Web 看板（设备注册中心、实时会话、Mock 管理）。面向开发 / 测试环境，无需在手机上安装或信任任何证书。

- 仓库：<https://github.com/gagaprince/fetchproxy>
- 使用文档：<https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md>
- 问题反馈：<https://github.com/gagaprince/fetchproxy/issues>

## 环境要求

Node.js >= 14.17.0（推荐 18 / 20 / 22 LTS）。

## 三种使用方式

```bash
# 方式一：全局安装（推荐长期使用）
npm install -g @fetch-tools/fetchproxy-server
fetch-tools start

# 方式二：npx 免安装临时运行
npx @fetch-tools/fetchproxy-server start

# 方式三：作为项目依赖固定版本
npm install -D @fetch-tools/fetchproxy-server
npx fetch-tools start
```

启动后访问终端输出的看板地址（默认 `http://localhost:8200`），局域网内手机用 `http://<电脑IP>:8200` 访问。

## CLI 参数

```bash
fetch-tools start [--port 8200] [--host 0.0.0.0] [--config ./fetch-tools.config.json] [--data-dir ./.fetch-tools]
fetch-tools device list                    # 查看已注册设备
fetch-tools device approve <deviceId>      # 审批设备
fetch-tools device disable <deviceId>      # 停用设备
fetch-tools device remove <deviceId>       # 删除设备
fetch-tools qrcode                         # 查看当前注册码
fetch-tools --version
```

## 数据存储

- 设备、Mock 规则等需要持久化的数据：默认写入 `--data-dir` 下的 SQLite（`better-sqlite3` 不可用时自动降级为 JSON 文件）；
- 会话数据仅存内存，平台重启即清空；
- 平台管理 API 暂无鉴权，且默认监听 `0.0.0.0`，**仅限内网开发 / 测试环境使用，不要暴露到公网**。

## 配合 SDK 使用

平台本身只负责透传与看板，业务工程需要接入对应 SDK：Web 用 `@fetch-tools/fetchproxy-plugin-vite` / `fetchproxy-plugin-webpack` 或 `fetchproxy-sdk-web`，小程序用 `fetchproxy-sdk-weapp` / `fetchproxy-sdk-uniapp` / `fetchproxy-sdk-taro`。完整接入步骤见[使用文档](https://github.com/gagaprince/fetchproxy/blob/main/docs/06-usage.md)。

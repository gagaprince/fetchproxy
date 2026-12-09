# @fetch-tools/fetchproxy-server

FetchTools 平台服务端：设备注册审批、HTTP 请求透传、Mock 引擎、会话实时看板，内置 CLI 命令 `fetch-tools`。

## 安装与启动

```bash
# 全局安装
npm install -g @fetch-tools/fetchproxy-server
fetch-tools start --port 8200

# 或免安装直接运行
npx @fetch-tools/fetchproxy-server start --port 8200
```

启动后打开 `http://<本机 IP>:8200` 进入看板：注册中心生成注册码/二维码，实时会话查看抓包，Mock 管理配置规则。设备信息等持久数据存 SQLite（`better-sqlite3` 不可用时自动降级文件存储），会话数据存内存。

## 要求

- Node.js >= 14.17.0（推荐 18 / 20 / 22 LTS）；转发基于 Node 内置 http/https，无全局 fetch 依赖
- 仅用于开发/测试环境，默认监听内网，管理 API 不鉴权，请勿暴露公网

完整使用手册见仓库 `docs/06-usage.md`。

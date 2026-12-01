<div align="center">
  <img src="./frontend/src/assets/logo.png" alt="SY MCSManager" width="420" />

# SY MCSManager v2.0.0

**MCSManager 社区增强版**

基于 MCSManager v10 二次开发，面向游戏服务器托管、实例交付和日常运维场景。

[![Version](https://img.shields.io/badge/version-v2.0.0-ec4899.svg)]()
[![License](https://img.shields.io/badge/license-Apache--2.0-green.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node.js-%3E%3D16.20.2-43853d.svg)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-blue.svg)]()

</div>

---

## 项目说明

SY MCSManager 是基于 [MCSManager](https://github.com/MCSManager/MCSManager) 的社区增强版。

当前公开仓库仅包含社区版：Panel、Daemon、前端界面、兑换码、套餐模板、公告、实例协作、多前端入口、移动端适配和品牌配置等功能。

私有扩展服务、生产密钥、运行数据和服务器备份不包含在本分支中。

## 功能概览

- 游戏服务器实例、终端、文件、计划任务和 Docker 管理。
- 邮箱注册、SMTP 配置、找回密码。
- 兑换码、批次导出、套餐模板和实例交付设置。
- 公告、全局搜索、实例协作（全部权限 / 观察者 / 自定义权限）。
- 多前端入口：多个域名共用一份数据，登录态互通，同一账号单点在线，按域名独立限流。
- 网站标题、Logo、Favicon、背景图和水印等品牌设置。
- 仅浅色模式的现代化界面，适配桌面端和移动端。

详细功能见 [FEATURES.md](./FEATURES.md)。

## 环境要求

- Node.js `>= 16.20.2`
- npm
- Docker（使用容器实例时需要）
- Windows 或 Linux

## 开发运行

安装依赖：

```bash
npm run install-dependents
```

启动开发环境：

```bash
npm run dev
```

默认端口：

- Panel：`23333`
- Daemon：`24444`

浏览器访问：

```text
http://127.0.0.1:23333
```

## 构建发布

分别构建：

```bash
cd frontend && npm run build-only
cd ../panel && npm run build
cd ../daemon && npm run build
```

生成社区版发布包：

```bash
npm run release
```

产物：

```text
release/community/symcsmanager-community-<version>.tar.gz
release/community/symcsmanager-community-<version>.tar.gz.sha256
```

## 多前端部署（可选）

多个域名指向同一份 Panel，数据只有一份，登录态互通：

```bash
# 1) 生成 nginx 配置（任意数量域名，每个域名独立限流，静态资源由 nginx 直出）
./deploy/gen-multifront.sh --http-only panel.example.com panel2.example.com

# 2) 把前端产物铺到各域名目录
./deploy/deploy-frontend.sh panel.example.com panel2.example.com

# 3) 后台 → 系统设置 → 会话 Cookie 域填父域 .example.com → 重启 mcsm-web
```

只有一个域名时**不需要**做任何配置。完整原理、参数、验证清单和常见坑见
[deploy/多前端部署说明.md](./deploy/多前端部署说明.md)。

## Docker 部署

使用社区版 compose：

```bash
docker compose -f compose.community.yml up -d --build
```

发布包中会包含 `docker-compose.yml`、`dockerfile/release-web.dockerfile` 和 `dockerfile/release-daemon.dockerfile`。

### Docker 容器代理

管理员可在「设置 → Docker 代理」为节点设置默认代理，或为一台 Docker 实例设置覆盖。关闭实例的覆盖时，它会继承节点的默认代理。保存后，配置在下次创建容器时生效，通常是停止后重新启动实例。实例 Docker 环境变量中已明确配置的代理变量优先。这里设置的是容器程序的出站代理，不用于 Daemon 拉取镜像；容器程序需支持对应的代理协议和环境变量。

旧 Daemon 无需升级：Panel 保存配置，并在面板发起启动或重启时，通过旧节点已有的实例配置接口更新 Docker 环境变量。已经在 Panel 保存过代理配置的节点升级后会继续由 Panel 管理。由 Daemon 自行触发的自动启动、崩溃重启和计划任务仍使用节点上最后一次写入的环境变量。禁用代理后，请从面板重启实例以应用变更。

可手动填写代理地址，或使用允许的 HTTPS API 动态获取地址。对于旧节点，在 **Panel 进程**设置 `MCSM_DOCKER_PROXY_API_ALLOWED_ORIGINS=https://proxy.example.com`（多个来源用逗号分隔），重启 Panel 后生效。对于支持原生代理配置的 SY Daemon，在节点的 `data/Config/global.json` 中设置 `"dockerProxyApiAllowedOrigins": ["https://proxy.example.com"]` 后重启节点。来源只包含 HTTPS 协议、域名及非默认端口。字段预览只返回 JSON 字段路径。如果已启用的动态代理无法解析，面板发起的启动会报错，避免直接联网。

启用代理认证后，代理凭据作为环境变量传入容器，因此容器内程序可以读取。节点默认代理请使用允许同节点实例共享的专用代理账号。

## 目录结构

```text
symcsmanager/
├─ common/          # Panel 与 Daemon 共用代码
├─ daemon/          # 节点守护进程、实例与 Docker 管理
├─ frontend/        # Vue 3 管理界面
├─ languages/       # 多语言资源
├─ panel/           # Web 后端、权限和业务服务
├─ prod-scripts/    # 生产环境脚本
└─ scripts/         # 构建和维护脚本
```

## 安全提醒

- 不要提交 `panel/data`、`daemon/data`、日志、上传文件、数据库、备份、`.env` 或发布归档。
- 发布前检查是否存在真实服务器地址、密钥、Token、注册表账号等敏感信息。
- 发布模式默认不包含 source map。
- Tool 镜像工作目录隔离可通过 `REDEEM_TOOL_IMAGE_REPOSITORY` 配置。
- 升级生产环境前请先备份运行数据。

更多内容见 [SECURITY.md](./SECURITY.md) 和 [OPEN_SOURCE_CHECKLIST.md](./OPEN_SOURCE_CHECKLIST.md)。

## 许可与致谢

- 上游项目：[MCSManager](https://github.com/MCSManager/MCSManager)
- 开源许可证：[Apache License 2.0](LICENSE)

本项目基于上游开源项目进行二次开发。使用、分发和修改时，请遵守 Apache License 2.0 及相关第三方组件许可证。

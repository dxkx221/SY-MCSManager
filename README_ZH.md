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

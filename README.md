<div align="center">
  <img src="./frontend/src/assets/logo.png" alt="SY MCSManager" width="420" />

# SY MCSManager v2.0.0

**MCSManager community enhanced edition**

Based on MCSManager v10, tailored for game server hosting, instance delivery and daily operations.

[![Version](https://img.shields.io/badge/version-v2.0.0-ec4899.svg)]()
[![License](https://img.shields.io/badge/license-Apache--2.0-green.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node.js-%3E%3D16.20.2-43853d.svg)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-blue.svg)]()

</div>

---

## About

SY MCSManager is an enhanced edition of [MCSManager](https://github.com/MCSManager/MCSManager).

This public repository contains the community edition only. It includes the Panel, Daemon, frontend UI, redeem-code workflows, plan templates, announcements, collaboration, tickets, social chat and mobile-friendly UI improvements.

Private extension services, production credentials, runtime data and deployment backups are not part of this branch.

## Features

- MCSManager Panel and Daemon for game server instance management.
- Docker-based instance delivery, terminal, file manager, scheduled tasks and image management.
- Email registration, SMTP configuration and password reset.
- Redeem codes, redeem batches, plan templates and instance delivery settings.
- Announcements, global search, staff roles, collaboration and ticket review.
- Social chat with moderation, reporting and retention controls.
- Brand settings for title, logo, favicon, background and watermark.
- Light-only polished UI with responsive desktop and mobile navigation.

More details are available in [FEATURES.md](./FEATURES.md).

## Requirements

- Node.js `>= 16.20.2`
- npm
- Docker when using container instances
- Windows or Linux

## Development

Install dependencies:

```bash
npm run install-dependents
```

Start all development services:

```bash
npm run dev
```

Default ports:

- Panel: `23333`
- Daemon: `24444`

Open:

```text
http://127.0.0.1:23333
```

## Build

Build frontend, Panel and Daemon manually:

```bash
cd frontend && npm run build-only
cd ../panel && npm run build
cd ../daemon && npm run build
```

Create a community release archive:

```bash
npm run release
```

Output:

```text
release/community/symcsmanager-community-<version>.tar.gz
release/community/symcsmanager-community-<version>.tar.gz.sha256
```

## Docker Deployment

Use the included community compose file:

```bash
docker compose -f compose.community.yml up -d --build
```

The release archive also includes `docker-compose.yml`, `dockerfile/release-web.dockerfile` and `dockerfile/release-daemon.dockerfile`.

## Project Structure

```text
symcsmanager/
├─ common/          # Shared Panel and Daemon utilities
├─ daemon/          # Daemon service, instances and Docker operations
├─ frontend/        # Vue 3 management UI
├─ languages/       # i18n resources
├─ panel/           # Web backend, permissions and business services
├─ prod-scripts/    # Production helper scripts
└─ scripts/         # Build and maintenance scripts
```

## Security Notes

- Do not commit `panel/data`, `daemon/data`, logs, uploads, databases, backups, `.env` files or release archives.
- Review generated source maps before publishing. Release mode disables source maps by default.
- Use placeholder values in documentation and examples.
- Optional ticket AI moderation is disabled unless `TICKET_AI_API_KEY`, `TICKET_AI_API_URL` and `TICKET_AI_MODEL` are configured.
- Optional Tool image workspace isolation uses `REDEEM_TOOL_IMAGE_REPOSITORY` when configured.
- Back up production data before upgrading an existing deployment.

See [SECURITY.md](./SECURITY.md) and [OPEN_SOURCE_CHECKLIST.md](./OPEN_SOURCE_CHECKLIST.md).

## License

- Upstream project: [MCSManager](https://github.com/MCSManager/MCSManager)
- License: [Apache License 2.0](LICENSE)

This project is based on the upstream open-source project. Please comply with Apache License 2.0 and all third-party component licenses when using, modifying or redistributing it.

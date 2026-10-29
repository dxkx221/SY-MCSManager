# Release Editions

This repository publishes the open-source community edition.

## Community Edition

- Intended for the default branch.
- Includes MCSManager, instance collaboration, multi-frontend entries, redeem codes and UI themes.
- Build with `npm run release` or `npm run release:community`.
- Docker Compose file: `compose.community.yml`.

Output:

```text
release/community/symcsmanager-community-<version>.tar.gz
```

After extracting the archive, run `docker compose up -d --build` in the `symcsmanager` directory.

## Suggested Branches

- `main`: community edition and default public documentation.

Keep commercial-only extensions outside this public branch.

## Publishing Checklist

1. Run `npm run release`.
2. Verify `release.json` has the expected edition.
3. Confirm the archive contains no private extension services.
4. Confirm generated source maps are not included in release mode.
5. Scan the repository and archives for credentials, private IP addresses and generated data.
6. Publish checksums alongside the release archives.

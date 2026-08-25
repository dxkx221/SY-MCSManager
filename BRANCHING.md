# Repository Branch Strategy

## Default Branch

- `main` is the public community edition.
- Keep commercial-only services and private deployment files outside this branch.
- Do not commit runtime data, logs, backups, release archives, generated source maps or credentials.

## Release Command

```bash
npm run release
```

The command generates:

```text
release/community/symcsmanager-community-<version>.tar.gz
release/community/symcsmanager-community-<version>.tar.gz.sha256
```

## Maintenance

- Apply shared MCSManager fixes to `main` first.
- Keep private extensions in a separate branch or repository.
- Review every file copied from a private branch before merging it into `main`.
- Tag community releases as `v<version>`.

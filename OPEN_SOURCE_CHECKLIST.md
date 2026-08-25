# Open-Source Publication Checklist

## Required Before First Push

- Confirm the repository owner, project name and default branch.
- Review project branding, screenshots, domains and contact information.
- Confirm that every included asset may be redistributed under the repository license.
- Remove server addresses, registry credentials, SSH credentials, private API keys and production environment files.
- Do not commit `data/`, `logs/`, uploads, databases, backups, release archives or `node_modules/`.
- Review generated source maps before publishing releases because they contain readable source code.
- Run dependency audits for the root, daemon, panel and frontend projects.
- Review all high-severity findings manually before changing locked dependency versions.

## Edition Checks

Community branch:

- No `user-center/` directory.
- No `UserCenterCard.vue`.
- No `/user-center` route or layout entry.
- No user-center Docker service or environment variables.
- `npm run release:community` succeeds.

## Release Checks

- Verify `release.json` edition and version.
- Verify the archive SHA256 against the generated checksum file.
- Run `docker compose config --quiet` on the extracted archive.
- Start the release in a clean environment and verify Web and Daemon health checks.
- Publish the license, changelog, archive and checksum together.

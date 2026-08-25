import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const edition = "community";

const outputRoot = resolve(root, "release", edition);
const bundleRoot = resolve(outputRoot, "symcsmanager");
const env = { ...process.env, MCSM_EDITION: edition, MCSM_RELEASE: "1" };

function run(args, cwd = root) {
  const isWindows = process.platform === "win32";
  const command = isWindows ? "cmd.exe" : "npm";
  const commandArgs = isWindows ? ["/d", "/s", "/c", `npm.cmd ${args.join(" ")}`] : args;
  const result = spawnSync(command, commandArgs, { cwd, env, stdio: "inherit", shell: false });
  if (result.status !== 0) {
    const reason = result.error ? `: ${result.error.message}` : "";
    throw new Error(`Command failed: npm ${args.join(" ")}${reason}`);
  }
}

function copyFile(source, target) {
  mkdirSync(resolve(target, ".."), { recursive: true });
  cpSync(source, target);
}

rmSync(outputRoot, { recursive: true, force: true });
rmSync(resolve(root, "daemon", "production"), { recursive: true, force: true });
rmSync(resolve(root, "panel", "production"), { recursive: true, force: true });
rmSync(resolve(root, "frontend", "dist"), { recursive: true, force: true });
mkdirSync(bundleRoot, { recursive: true });

run(["run", "build"], resolve(root, "daemon"));
run(["run", "build"], resolve(root, "panel"));
run(["run", "build-only"], resolve(root, "frontend"));

for (const service of ["daemon", "web"]) {
  const source = service === "daemon" ? "daemon" : "panel";
  const target = resolve(bundleRoot, service);
  mkdirSync(target, { recursive: true });
  copyFile(resolve(root, source, "production", "app.js"), resolve(target, "app.js"));
  if (existsSync(resolve(root, source, "production", "app.js.map"))) {
    copyFile(resolve(root, source, "production", "app.js.map"), resolve(target, "app.js.map"));
  }
  copyFile(resolve(root, source, "package.json"), resolve(target, "package.json"));
  copyFile(resolve(root, source, "package-lock.json"), resolve(target, "package-lock.json"));
}
cpSync(resolve(root, "frontend", "dist"), resolve(bundleRoot, "web", "public"), { recursive: true });

for (const file of [
  "LICENSE",
  "README.md",
  "README_ZH.md",
  "RELEASES.md",
  "BRANCHING.md",
  "OPEN_SOURCE_CHECKLIST.md"
]) {
  if (existsSync(resolve(root, file))) copyFile(resolve(root, file), resolve(bundleRoot, file));
}
copyFile(resolve(root, `compose.${edition}.yml`), resolve(bundleRoot, "docker-compose.yml"));
copyFile(resolve(root, "dockerfile", "release-web.dockerfile"), resolve(bundleRoot, "dockerfile", "release-web.dockerfile"));
copyFile(resolve(root, "dockerfile", "release-daemon.dockerfile"), resolve(bundleRoot, "dockerfile", "release-daemon.dockerfile"));

const manifest = {
  name: "SY MCSManager",
  edition,
  version: JSON.parse(readFileSync(resolve(root, "panel", "package.json"), "utf8")).version,
  builtAt: new Date().toISOString(),
  includesUserCenter: false
};
writeFileSync(resolve(bundleRoot, "release.json"), `${JSON.stringify(manifest, null, 2)}\n`);

const archiveName = `symcsmanager-${edition}-${manifest.version}.tar.gz`;
const archive = resolve(outputRoot, archiveName);
const tar = spawnSync("tar", ["-czf", archive, "-C", outputRoot, "symcsmanager"], {
  cwd: root,
  stdio: "inherit",
  shell: false
});
if (tar.status !== 0) throw new Error("Unable to create release archive");

const checksum = createHash("sha256").update(readFileSync(archive)).digest("hex");
writeFileSync(resolve(outputRoot, `${archiveName}.sha256`), `${checksum}  ${archiveName}\n`);

console.log(`Release created: ${archive}`);
console.log(`SHA256: ${checksum}`);

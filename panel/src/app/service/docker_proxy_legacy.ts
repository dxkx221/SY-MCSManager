import { StorageSubsystem } from "mcsmanager-common";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import path from "node:path";
import { $t } from "../i18n";
import { fetchLegacyProxyApi, requireAllowedLegacyProxyApiTarget } from "./docker_proxy_legacy_api";
import { logger } from "./log";
import RemoteRequest from "./remote_command";
import RemoteServiceSubsystem from "./remote_service";

type ProxyConfig = Required<IGlobalInstanceDockerProxyConfig>;
type InstanceEnvConfig = { docker?: { env?: IGlobalInstanceDockerConfig["env"] | null } | null };
type ProxyRecord = { config?: ProxyConfig; managed?: string[]; pending?: boolean; panelManaged?: true };

const PROTOCOLS = ["http", "https", "socks4", "socks4a", "socks5", "socks5h"] as const;
const PROXY_KEYS = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"];
const MAX_FIELD_DEPTH = 24;
const MAX_FIELD_PATHS = 256;
const MAX_FIELD_PATH_LENGTH = 512;
const FIELD_PATH = /^(?:[\w-]+|\[\d+\])(?:\.[\w-]+|\[\d+\])*$/;
const DATA_DIR = path.join(StorageSubsystem.DATA_PATH, "LegacyDockerProxy");
const instanceOperations = new Map<string, Promise<unknown>>();

const DEFAULT_CONFIG: ProxyConfig = {
  enabled: false,
  source: "manual",
  protocol: "http",
  host: "",
  port: 0,
  authEnabled: false,
  username: "",
  password: "",
  noProxy: "",
  apiUrl: "",
  apiMethod: "GET",
  apiParams: "",
  apiFieldPath: ""
};

function invalidConfig() {
  return new Error($t("TXT_CODE_DOCKER_PROXY_INVALID_CONFIG"));
}

function setupFailed() {
  return new Error($t("TXT_CODE_DOCKER_PROXY_SETUP_FAILED"));
}

function readObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalidConfig();
  return value as Record<string, unknown>;
}

function readText(value: unknown, maxLength: number) {
  if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u001f\u007f]/.test(value)) {
    throw invalidConfig();
  }
  try {
    encodeURIComponent(value);
  } catch {
    throw invalidConfig();
  }
  return value;
}

function readEnum<T extends string>(value: unknown, choices: readonly T[]): T {
  if (!choices.includes(value as T)) throw invalidConfig();
  return value as T;
}

function hasOwn(value: object, key: string) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function readApiOptions(input: Record<string, unknown>, previous = DEFAULT_CONFIG) {
  return {
    apiUrl: readText(input.apiUrl === undefined ? previous.apiUrl : input.apiUrl, 4096).trim(),
    apiMethod: readEnum(input.apiMethod ?? "GET", ["GET", "POST"] as const),
    apiParams: readText(
      input.apiParams === undefined ? previous.apiParams : input.apiParams,
      8192
    )
  };
}

function normalizeHost(value: string) {
  const host = readText(value, 255).replace(/^\[([^\]]+)\]$/, "$1");
  if (isIP(host) === 6) return `[${host}]`;
  if (isIP(host) === 4) return host;
  if (
    host.length > 253 ||
    !host
      .replace(/\.$/, "")
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  ) {
    throw invalidConfig();
  }
  return host;
}

function normalizeConfig(input: unknown, previous = DEFAULT_CONFIG): ProxyConfig {
  const raw = readObject(input);
  const config = { ...DEFAULT_CONFIG };
  for (const key of ["enabled", "authEnabled"] as const) {
    if (!hasOwn(raw, key)) continue;
    const value = raw[key];
    if (typeof value !== "boolean") throw invalidConfig();
    config[key] = value;
  }
  config.source = readEnum(raw.source ?? config.source, ["manual", "api"]);
  config.protocol = readEnum(raw.protocol ?? config.protocol, PROTOCOLS);
  const host = readText(raw.host ?? "", 255).trim();
  if (host) config.host = normalizeHost(host);
  if (hasOwn(raw, "port")) {
    const port = raw.port;
    if (typeof port !== "number" || !Number.isInteger(port) || port < 0 || port > 65535) {
      throw invalidConfig();
    }
    config.port = port;
  }
  config.username = readText(raw.username ?? "", 512);
  config.password = readText(raw.password === undefined ? previous.password : raw.password, 4096);
  config.noProxy = readText(raw.noProxy ?? "", 8192);
  Object.assign(config, readApiOptions(raw, previous));
  config.apiFieldPath = readText(raw.apiFieldPath ?? "", MAX_FIELD_PATH_LENGTH).trim();
  if (config.apiFieldPath && !FIELD_PATH.test(config.apiFieldPath)) throw invalidConfig();
  if (config.enabled && config.source === "manual" && (!config.host || !config.port)) {
    throw invalidConfig();
  }
  return config;
}

function publicConfig(config = DEFAULT_CONFIG): IGlobalDockerProxyPublicConfig {
  const { password, apiUrl, apiParams, ...visible } = config;
  return {
    ...visible,
    hasPassword: Boolean(password),
    hasApiUrl: Boolean(apiUrl),
    hasApiParams: Boolean(apiParams)
  };
}

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function recordPath(daemonId: string, instanceUuid?: string) {
  return path.join(DATA_DIR, `${fingerprint(JSON.stringify([daemonId, instanceUuid]))}.json`);
}

function readRecord(file: string): ProxyRecord {
  try {
    const data = readObject(JSON.parse(readFileSync(file, "utf8")));
    if (data.config !== undefined && typeof readObject(data.config).enabled !== "boolean") {
      throw invalidConfig();
    }
    const managed = data.managed;
    if (
      (managed !== undefined &&
        (!Array.isArray(managed) ||
          !managed.every((entry) => typeof entry === "string" && /^[a-f0-9]{64}$/.test(entry)))) ||
      (data.pending !== undefined && typeof data.pending !== "boolean") ||
      (data.panelManaged !== undefined && data.panelManaged !== true)
    ) {
      throw invalidConfig();
    }
    return {
      config: data.config === undefined ? undefined : normalizeConfig(data.config),
      managed,
      pending: data.pending,
      panelManaged: data.panelManaged
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    // JSON parsing errors can quote persisted credentials.
    logger.warn("[DockerProxy] Unable to read Panel proxy state");
    throw setupFailed();
  }
}

function writeRecord(file: string, record: ProxyRecord) {
  if (!record.config && !record.managed?.length && !record.panelManaged) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const temporaryFile = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporaryFile, JSON.stringify(record), { mode: 0o600, flag: "wx" });
    renameSync(temporaryFile, file);
  } finally {
    rmSync(temporaryFile, { force: true });
  }
}

export async function withLegacyProxyLock<T>(
  daemonId: string,
  instanceUuid: string,
  action: () => Promise<T> | T
): Promise<T> {
  const key = recordPath(daemonId, instanceUuid);
  const previous = instanceOperations.get(key) ?? Promise.resolve();
  const operation = previous.catch(() => undefined).then(action);
  instanceOperations.set(key, operation);
  try {
    return await operation;
  } finally {
    if (instanceOperations.get(key) === operation) instanceOperations.delete(key);
  }
}

function remoteFor(daemonId: string) {
  return new RemoteRequest(RemoteServiceSubsystem.getInstance(daemonId));
}

async function instanceConfig(remote: RemoteRequest, instanceUuid: string) {
  const detail = await remote.request<{ config?: IGlobalInstanceConfig }>("instance/detail", {
    instanceUuid
  });
  if (!detail?.config || typeof detail.config !== "object" || Array.isArray(detail.config)) {
    throw invalidConfig();
  }
  return detail.config;
}

async function validateDockerInstance(daemonId: string, instanceUuid: string) {
  const config = await instanceConfig(remoteFor(daemonId), instanceUuid);
  if (config.processType !== "docker") throw invalidConfig();
}

export async function getLegacyProxyConfig(
  daemonId: string,
  instanceUuid?: string
): Promise<IGlobalDockerProxyPublicConfig> {
  if (instanceUuid !== undefined) await validateDockerInstance(daemonId, instanceUuid);
  return publicConfig(readRecord(recordPath(daemonId, instanceUuid)).config);
}

export function isPanelManagedDockerProxy(daemonId: string) {
  return readRecord(recordPath(daemonId)).panelManaged === true;
}

export async function saveLegacyProxyConfig(
  daemonId: string,
  input: unknown,
  instanceUuid?: string
): Promise<IGlobalDockerProxyPublicConfig> {
  const file = recordPath(daemonId, instanceUuid);
  const save = () => {
    const current = readRecord(file);
    const config = normalizeConfig(input, current.config);
    if (config.source === "api" && config.apiUrl) requireAllowedLegacyProxyApiTarget(config.apiUrl);
    if (instanceUuid === undefined) {
      writeRecord(file, { ...current, config, panelManaged: true });
    } else {
      const nodeFile = recordPath(daemonId);
      const node = readRecord(nodeFile);
      if (!node.panelManaged) writeRecord(nodeFile, { ...node, panelManaged: true });
      writeRecord(file, { ...current, config });
    }
    return publicConfig(config);
  };
  if (instanceUuid === undefined) return save();
  return withLegacyProxyLock(daemonId, instanceUuid, async () => {
    await validateDockerInstance(daemonId, instanceUuid);
    return save();
  });
}

// Called after the instance has been deleted on the node.
export async function removeLegacyProxyConfig(daemonId: string, instanceUuid: string) {
  await withLegacyProxyLock(daemonId, instanceUuid, () => {
    writeRecord(recordPath(daemonId, instanceUuid), {});
  });
}

function getFieldValue(value: unknown, fieldPath: string) {
  for (const key of fieldPath.match(/[\w-]+/g) ?? []) {
    if (!value || typeof value !== "object" || !hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function extractEndpoint(value: unknown, depth = 0): { host: string; port: number } | undefined {
  if (depth > MAX_FIELD_DEPTH) return undefined;
  let host: unknown;
  let port: unknown;
  if (typeof value === "string") {
    const match = /^(\[[a-f\d:]+\]|[^:]+):(\d+)$/i.exec(value.trim());
    if (match) [, host, port] = match;
  } else if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    host = record.host ?? record.ip ?? record.address ?? record.hostname ?? record.addr;
    port = record.port ?? record.p ?? record.port_number;
  }
  if (
    typeof host === "string" &&
    (typeof port === "number" || (typeof port === "string" && /^\d+$/.test(port)))
  ) {
    const portNumber = Number(port);
    if (Number.isInteger(portNumber) && portNumber > 0 && portNumber <= 65535) {
      try {
        return { host: normalizeHost(host), port: portNumber };
      } catch {
        // Continue searching this subtree when a candidate is not a valid endpoint.
      }
    }
  }
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) {
      const endpoint = extractEndpoint(child, depth + 1);
      if (endpoint) return endpoint;
    }
  }
  return undefined;
}

export async function previewLegacyProxyApi(input: unknown): Promise<{ paths: string[] }> {
  const { apiUrl, apiMethod, apiParams } = readApiOptions(readObject(input));
  const response = await fetchLegacyProxyApi(apiUrl, apiMethod, apiParams);
  const paths: string[] = [];
  const visit = (value: unknown, fieldPath: string, depth: number) => {
    if (
      paths.length >= MAX_FIELD_PATHS ||
      depth > MAX_FIELD_DEPTH ||
      fieldPath.length > MAX_FIELD_PATH_LENGTH
    ) {
      return;
    }
    if (fieldPath) paths.push(fieldPath);
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (paths.length >= MAX_FIELD_PATHS) break;
      if (!key || /[^\w-]/.test(key)) continue;
      const childPath = Array.isArray(value)
        ? `${fieldPath}[${key}]`
        : fieldPath
          ? `${fieldPath}.${key}`
          : key;
      visit(child, childPath, depth + 1);
    }
  };
  visit(response, "", 0);
  return { paths };
}

function envKey(entry: string) {
  return entry.split("=", 1)[0].toUpperCase();
}

function separateManagedEnv(env: string[], managed: string[]) {
  const remaining = new Set(managed);
  const custom: string[] = [];
  const owned: string[] = [];
  // Injection appends to env. Remove at most one matching occurrence per recorded entry.
  for (let index = env.length - 1; index >= 0; index--) {
    const entry = env[index];
    if (
      typeof entry === "string" &&
      PROXY_KEYS.includes(envKey(entry)) &&
      remaining.delete(fingerprint(entry))
    ) {
      owned.push(entry);
    } else {
      custom.push(entry);
    }
  }
  return { custom: custom.reverse(), owned: owned.reverse() };
}

function withEnv<T extends InstanceEnvConfig>(config: T, env: string[]): T {
  return { ...config, docker: { ...config.docker, env } };
}

export function hideLegacyManagedEnv<T extends InstanceEnvConfig | null | undefined>(
  daemonId: string,
  instanceUuid: string,
  config: T
): T {
  const env = config?.docker?.env;
  if (!config || !Array.isArray(env) || !env.length) return config;
  const managed = readRecord(recordPath(daemonId, instanceUuid)).managed;
  if (!managed?.length) return config;
  const { custom, owned } = separateManagedEnv(env, managed);
  return owned.length ? withEnv(config, custom) : config;
}

// The caller holds withLegacyProxyLock through the subsequent instance/update request.
export async function preserveLegacyManagedEnv<T extends InstanceEnvConfig | null | undefined>(
  daemonId: string,
  instanceUuid: string,
  config: T
): Promise<T> {
  const env = config?.docker?.env;
  if (!config || !Array.isArray(env)) return config;
  const managed = readRecord(recordPath(daemonId, instanceUuid)).managed;
  if (!managed?.length) return config;
  try {
    const current = await instanceConfig(remoteFor(daemonId), instanceUuid);
    const { owned } = separateManagedEnv(current.docker?.env ?? [], managed);
    const edited = new Set(env.filter((entry) => typeof entry === "string").map(envKey));
    const retained = owned.filter((entry) => !edited.has(envKey(entry)));
    return retained.length ? withEnv(config, [...env, ...retained]) : config;
  } catch {
    throw setupFailed();
  }
}

async function buildManagedEnv(config: ProxyConfig, custom: string[]) {
  let { host, port } = config;
  if (config.source === "api") {
    const response = await fetchLegacyProxyApi(config.apiUrl, config.apiMethod, config.apiParams);
    const endpoint = extractEndpoint(getFieldValue(response, config.apiFieldPath));
    if (!endpoint) throw setupFailed();
    ({ host, port } = endpoint);
  }
  const credentials =
    config.authEnabled && (config.username || config.password)
      ? `${encodeURIComponent(config.username)}:${encodeURIComponent(config.password)}@`
      : "";
  const proxyUrl = `${config.protocol}://${credentials}${host}:${port}`;
  const noProxy = new Set(
    config.noProxy
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
  );
  for (const entry of ["localhost", "127.0.0.1", "::1"]) noProxy.add(entry);
  const existing = new Set(custom.filter((entry) => typeof entry === "string").map(envKey));
  const additions: string[] = [];
  for (const key of PROXY_KEYS) {
    if (existing.has(key)) continue;
    const value = key === "NO_PROXY" ? [...noProxy].join(",") : proxyUrl;
    additions.push(`${key}=${value}`, `${key.toLowerCase()}=${value}`);
  }
  return additions;
}

export async function prepareLegacyDockerProxy(daemonId: string, instanceUuid: string) {
  await withLegacyProxyLock(daemonId, instanceUuid, async () => {
    const file = recordPath(daemonId, instanceUuid);
    const instance = readRecord(file);
    const managed = instance.managed ?? [];
    const configured = instance.config?.enabled ? instance.config : readRecord(recordPath(daemonId)).config;
    if (!managed.length && !configured?.enabled) return;

    try {
      const remote = remoteFor(daemonId);
      const config = await instanceConfig(remote, instanceUuid);
      const env = config.docker?.env ?? [];
      if (!Array.isArray(env)) throw setupFailed();
      const { custom, owned } = separateManagedEnv(env, managed);
      const updateEnv = (env: string[]) =>
        remote.request("instance/update", { instanceUuid, config: { docker: { env } } });
      let current = managed;
      if (instance.pending) {
        // A failed update can leave memory and disk on the Daemon with different values.
        // Confirm what is now present before attempting another change (e.g. a rotated API result).
        await updateEnv(env);
        current = owned.map(fingerprint);
        writeRecord(file, { config: instance.config, managed: current });
      }

      const additions =
        config.processType === "docker" && configured?.enabled
          ? await buildManagedEnv(configured, custom)
          : [];
      const merged = [...custom, ...additions];
      const next = additions.map(fingerprint);
      const changed =
        merged.length !== env.length || merged.some((entry, index) => entry !== env[index]);
      if (changed) {
        writeRecord(file, {
          config: instance.config,
          managed: [...new Set([...owned.map(fingerprint), ...next])],
          pending: true
        });
        await updateEnv(merged);
      }
      if (
        changed ||
        current.length !== next.length ||
        current.some((entry, index) => entry !== next[index])
      ) {
        writeRecord(file, { config: instance.config, managed: next });
      }
    } catch {
      logger.warn("[DockerProxy] Unable to prepare the legacy Docker proxy environment");
      throw setupFailed();
    }
  });
}

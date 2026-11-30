import { isIP } from "node:net";
import StorageSubsystem from "../common/system_storage";
import { globalConfiguration } from "../entity/config";
import { DockerProxyConfig } from "../entity/docker_proxy_config";
import { $t } from "../i18n";
import { fetchProxyApi, requireAllowedProxyApiTarget } from "./docker_proxy_api";
import logger from "./log";

const INSTANCE_PROXY_CATEGORY = "InstanceDockerProxy";
const PROTOCOLS = ["http", "https", "socks4", "socks4a", "socks5", "socks5h"] as const;
const MAX_FIELD_DEPTH = 24;
const MAX_PREVIEW_PATHS = 256;
const MAX_FIELD_PATH_LENGTH = 512;
const FIELD_PATH_PATTERN = /^(?:[\w-]+|\[\d+\])(?:\.[\w-]+|\[\d+\])*$/;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

function readRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid config");
  return value as Record<string, unknown>;
}

function readText(value: unknown, maxLength: number) {
  if (typeof value !== "string" || value.length > maxLength || CONTROL_CHARACTERS.test(value)) {
    throw new Error("Invalid config field");
  }
  // Ensure credentials can be safely encoded in the Docker environment URL.
  encodeURIComponent(value);
  return value;
}

function readEnum<T extends string>(value: unknown, choices: readonly T[]): T {
  if (!choices.includes(value as T)) throw new Error("Invalid config option");
  return value as T;
}

function readApiOptions(raw: Record<string, unknown>, previous = new DockerProxyConfig()) {
  return {
    apiUrl: readText(Object.hasOwn(raw, "apiUrl") ? raw.apiUrl : previous.apiUrl, 4096).trim(),
    apiMethod: readEnum(raw.apiMethod ?? "GET", ["GET", "POST"] as const),
    apiParams: readText(Object.hasOwn(raw, "apiParams") ? raw.apiParams : previous.apiParams, 8192)
  };
}

function normalizeHost(value: string) {
  const host = value.replace(/^\[([^\]]+)\]$/, "$1");
  if (isIP(host) === 6) return `[${host}]`;
  if (isIP(host) === 4) return host;
  if (
    host.length > 253 ||
    !host
      .replace(/\.$/, "")
      .split(".")
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  )
    throw new Error("Invalid proxy host");
  return host;
}

function normalizeConfig(input: unknown, previous = new DockerProxyConfig()): DockerProxyConfig {
  const raw = readRecord(input);
  const config = new DockerProxyConfig();

  for (const key of ["enabled", "authEnabled"] as const) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== "boolean") throw new Error("Invalid config switch");
    config[key] = raw[key];
  }
  config.source = readEnum(raw.source ?? config.source, ["manual", "api"]);
  config.protocol = readEnum(raw.protocol ?? config.protocol, PROTOCOLS);
  config.host = readText(raw.host ?? "", 255).trim();
  if (config.host) config.host = normalizeHost(config.host);
  if (raw.port !== undefined) {
    if (
      typeof raw.port !== "number" ||
      !Number.isInteger(raw.port) ||
      raw.port < 0 ||
      raw.port > 65535
    ) {
      throw new Error("Invalid proxy port");
    }
    config.port = raw.port;
  }
  config.username = readText(raw.username ?? "", 512);
  config.password = readText(
    Object.hasOwn(raw, "password") ? raw.password : previous.password,
    4096
  );
  config.noProxy = readText(raw.noProxy ?? "", 8192);
  Object.assign(config, readApiOptions(raw, previous));
  config.apiFieldPath = readText(raw.apiFieldPath ?? "", MAX_FIELD_PATH_LENGTH).trim();
  if (config.apiFieldPath && !FIELD_PATH_PATTERN.test(config.apiFieldPath)) {
    throw new Error("Invalid proxy API field path");
  }
  if (config.enabled && config.source === "manual" && (!config.host || !config.port)) {
    throw new Error("Missing manual proxy endpoint");
  }
  return config;
}

function publicConfig(config: DockerProxyConfig): IGlobalDockerProxyPublicConfig {
  return {
    enabled: config.enabled,
    source: config.source,
    protocol: config.protocol,
    host: config.host,
    port: config.port,
    authEnabled: config.authEnabled,
    username: config.username,
    noProxy: config.noProxy,
    apiMethod: config.apiMethod,
    apiFieldPath: config.apiFieldPath,
    hasPassword: Boolean(config.password),
    hasApiUrl: Boolean(config.apiUrl),
    hasApiParams: Boolean(config.apiParams)
  };
}

function loadInstanceProxyConfig(instanceUuid: string): DockerProxyConfig {
  let file: string;
  try {
    file = StorageSubsystem.readFile(`${INSTANCE_PROXY_CATEGORY}/${instanceUuid}.json`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new DockerProxyConfig();
    throw error;
  }
  // A missing override inherits the node default. An unreadable override must not do so.
  const data = readRecord(JSON.parse(file));
  if (typeof data.enabled !== "boolean") throw new Error("Invalid proxy override");
  const config = new DockerProxyConfig();
  for (const key of Object.keys(config)) {
    if (Object.hasOwn(data, key)) Object.assign(config, { [key]: data[key] });
  }
  return config;
}

export function getNodeProxyConfig() {
  return publicConfig(globalConfiguration.config.dockerProxy ?? new DockerProxyConfig());
}

export function setNodeProxyConfig(input: unknown) {
  const config = globalConfiguration.config;
  const previous = config.dockerProxy;
  const next = normalizeConfig(input, previous ?? new DockerProxyConfig());
  if (next.source === "api" && next.apiUrl) requireAllowedProxyApiTarget(next.apiUrl);
  config.dockerProxy = next;
  try {
    globalConfiguration.store();
  } catch (error) {
    config.dockerProxy = previous;
    throw error;
  }
  return publicConfig(config.dockerProxy);
}

export function getInstanceProxyConfig(instanceUuid: string) {
  return publicConfig(loadInstanceProxyConfig(instanceUuid));
}

export function setInstanceProxyConfig(instanceUuid: string, input: unknown) {
  const config = normalizeConfig(input, loadInstanceProxyConfig(instanceUuid));
  if (config.source === "api" && config.apiUrl) requireAllowedProxyApiTarget(config.apiUrl);
  StorageSubsystem.store(INSTANCE_PROXY_CATEGORY, instanceUuid, config);
  return publicConfig(config);
}

export function deleteInstanceProxyConfig(instanceUuid: string) {
  StorageSubsystem.delete(INSTANCE_PROXY_CATEGORY, instanceUuid);
}

function getFieldValue(value: unknown, path: string): unknown {
  for (const key of path.match(/[\w-]+/g) || []) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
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
        // The candidate is not a proxy address; continue looking within the selected value.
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

export async function previewProxyApi(input: unknown) {
  const { apiUrl, apiMethod, apiParams } = readApiOptions(readRecord(input));
  const response = await fetchProxyApi(apiUrl, apiMethod, apiParams);
  const paths: string[] = [];
  const visit = (value: unknown, path: string, depth: number) => {
    if (
      paths.length >= MAX_PREVIEW_PATHS ||
      depth > MAX_FIELD_DEPTH ||
      path.length > MAX_FIELD_PATH_LENGTH
    )
      return;
    if (path) paths.push(path);
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (paths.length >= MAX_PREVIEW_PATHS) break;
      if (!/^[\w-]+$/.test(key)) continue;
      const childPath = Array.isArray(value) ? `${path}[${key}]` : path ? `${path}.${key}` : key;
      visit(child, childPath, depth + 1);
    }
  };
  visit(response, "", 0);
  return { paths };
}

export async function buildDockerProxyEnv(instanceUuid: string, env: string[]) {
  try {
    const override = loadInstanceProxyConfig(instanceUuid);
    const selected = override?.enabled === true ? override : globalConfiguration.config.dockerProxy;
    if (selected?.enabled !== true) return env;
    const config = normalizeConfig(selected);
    let { host, port } = config;
    if (config.source === "api") {
      const response = await fetchProxyApi(config.apiUrl, config.apiMethod, config.apiParams);
      const endpoint = extractEndpoint(getFieldValue(response, config.apiFieldPath));
      if (!endpoint) throw new Error("Docker proxy API returned no valid endpoint");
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
    const existing = new Set(env.map((entry) => String(entry).split("=", 1)[0].toUpperCase()));
    const merged = [...env];
    for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"]) {
      if (existing.has(key)) continue;
      const value = key === "NO_PROXY" ? [...noProxy].join(",") : proxyUrl;
      merged.push(`${key}=${value}`, `${key.toLowerCase()}=${value}`);
    }
    return merged.length === env.length ? env : merged;
  } catch {
    logger.warn(`[DockerProxy] Unable to configure proxy environment for instance ${instanceUuid}`);
    throw new Error($t("TXT_CODE_DOCKER_PROXY_SETUP_FAILED"));
  }
}

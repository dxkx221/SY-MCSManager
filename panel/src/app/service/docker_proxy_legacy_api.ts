import { promises as dns } from "node:dns";
import https from "node:https";
import net from "node:net";
import { $t } from "../i18n";

const MAX_RESPONSE_BYTES = 256 * 1024;
const API_TIMEOUT_MS = 8000;
const MAX_ACTIVE_REQUESTS = 8;
let activeRequests = 0;

// The Panel's Node 14 type declarations predate BlockList; supported Node runtimes provide it.
interface AddressBlockList {
  addSubnet(address: string, prefix: number, family?: "ipv4" | "ipv6"): void;
  check(address: string, family?: "ipv4" | "ipv6"): boolean;
}
const { BlockList, isIP } = net as typeof net & { BlockList: new () => AddressBlockList };
const reservedIPv4 = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["168.63.129.16", 32],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3]
] as const) {
  reservedIPv4.addSubnet(address, prefix);
}

const globalIPv6 = new BlockList();
globalIPv6.addSubnet("2000::", 3, "ipv6");
const reservedIPv6 = new BlockList();
for (const [address, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3ffe::", 16],
  ["3fff::", 20]
] as const) {
  reservedIPv6.addSubnet(address, prefix, "ipv6");
}

function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !reservedIPv4.check(address);
  return family === 6 && globalIPv6.check(address, "ipv6") && !reservedIPv6.check(address, "ipv6");
}

export function requireAllowedLegacyProxyApiTarget(url: string) {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    throw new Error($t("TXT_CODE_DOCKER_PROXY_INVALID_CONFIG"));
  }
  if (
    !/^https:\/\//i.test(url) ||
    /[\\#\u0000-\u0020\u007f]/.test(url) ||
    target.protocol !== "https:" ||
    target.username ||
    target.password ||
    isIP(target.hostname) ||
    !target.hostname.includes(".") ||
    target.hostname.endsWith(".")
  ) {
    throw new Error($t("TXT_CODE_DOCKER_PROXY_INVALID_CONFIG"));
  }
  const allowed = (process.env.MCSM_DOCKER_PROXY_API_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .some((origin) => origin === target.origin || origin === `${target.origin}/`);
  if (!allowed) throw new Error($t("TXT_CODE_DOCKER_PROXY_API_ORIGIN_NOT_ALLOWED"));
  return target;
}

async function resolvePublicAddress(hostname: string, resolver: dns.Resolver) {
  const ignoreNoRecords = (error: NodeJS.ErrnoException): string[] => {
    if (error.code === "ENODATA") return [];
    throw error;
  };
  const [ipv4, ipv6] = await Promise.all([
    resolver.resolve4(hostname).catch(ignoreNoRecords),
    resolver.resolve6(hostname).catch(ignoreNoRecords)
  ]);
  const addresses = [...ipv4, ...ipv6];
  if (!addresses.length || !addresses.every(isPublicAddress)) {
    throw new Error("Docker proxy API DNS did not return exclusively public addresses");
  }
  return addresses[0];
}

function requestJson(
  target: URL,
  address: string,
  method: "GET" | "POST",
  params: string,
  signal: AbortSignal
) {
  const encodedParams = new URLSearchParams(params);
  if (method === "GET") {
    for (const [key, value] of encodedParams) target.searchParams.append(key, value);
  }
  const body = method === "POST" ? encodedParams.toString() : "";
  const options = {
    // Pin the connection address while authenticating TLS against the allowlisted hostname.
    hostname: address,
    servername: target.hostname,
    port: target.port || "443",
    path: target.pathname + target.search,
    agent: false as const,
    rejectUnauthorized: true,
    method,
    signal,
    headers: {
      Host: target.host,
      Accept: "application/json",
      "Accept-Encoding": "identity",
      ...(method === "POST" && {
        "Content-Type": "application/x-www-form-urlencoded",
        "Content-Length": Buffer.byteLength(body)
      })
    }
  };
  return new Promise<unknown>((resolve, reject) => {
    const request = https.request(options, (response) => {
      response.on("error", reject);
      if (
        !response.statusCode ||
        response.statusCode < 200 ||
        response.statusCode >= 300 ||
        Number(response.headers["content-length"]) > MAX_RESPONSE_BYTES
      ) {
        response.destroy(new Error("Docker proxy API response was refused"));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          response.destroy(new Error("Docker proxy API response exceeded the size limit"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(new Error("Docker proxy API response is not JSON"));
        }
      });
    });
    request.on("error", reject);
    request.end(body);
  });
}

export async function fetchLegacyProxyApi(apiUrl: string, method: "GET" | "POST", params: string) {
  const target = requireAllowedLegacyProxyApiTarget(apiUrl);
  const requestError = () => new Error($t("TXT_CODE_DOCKER_PROXY_API_REQUEST_FAILED"));
  if (activeRequests >= MAX_ACTIVE_REQUESTS) throw requestError();

  const resolver = new dns.Resolver();
  const controller = new AbortController();
  const deadline = setTimeout(() => {
    controller.abort();
    resolver.cancel();
  }, API_TIMEOUT_MS);
  activeRequests++;
  try {
    const address = await resolvePublicAddress(target.hostname, resolver);
    return await requestJson(target, address, method, params, controller.signal);
  } catch {
    // Network errors can include the provider URL, path or credentials.
    throw requestError();
  } finally {
    clearTimeout(deadline);
    activeRequests--;
    resolver.cancel();
  }
}

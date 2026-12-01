import { Resolver } from "node:dns/promises";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { globalConfiguration } from "../entity/config";

const MAX_RESPONSE_BYTES = 256 * 1024;
const API_TIMEOUT_MS = 8000;
const MAX_ACTIVE_REQUESTS = 8;
let activeRequests = 0;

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
] as const)
  reservedIPv4.addSubnet(address, prefix);

const globalIPv6 = new BlockList();
globalIPv6.addSubnet("2000::", 3, "ipv6");
const reservedIPv6 = new BlockList();
for (const [address, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3ffe::", 16],
  ["3fff::", 20]
] as const)
  reservedIPv6.addSubnet(address, prefix, "ipv6");

function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !reservedIPv4.check(address);
  return family === 6 && globalIPv6.check(address, "ipv6") && !reservedIPv6.check(address, "ipv6");
}

export class DockerProxyApiOriginError extends Error {}
export class DockerProxyApiRequestError extends Error {}

export function requireAllowedProxyApiTarget(url: string) {
  const target = new URL(url);
  if (
    !/^https:\/\//i.test(url) ||
    target.protocol !== "https:" ||
    target.username ||
    target.password ||
    target.hash ||
    isIP(target.hostname) ||
    target.hostname.startsWith("[") ||
    !target.hostname.includes(".") ||
    target.hostname.endsWith(".")
  )
    throw new Error("Invalid Docker proxy API target");
  const origins = globalConfiguration.config.dockerProxyApiAllowedOrigins;
  const allowed =
    Array.isArray(origins) &&
    origins.some((value) => {
      if (typeof value !== "string") return false;
      return value === target.origin || value === `${target.origin}/`;
    });
  if (!allowed) throw new DockerProxyApiOriginError("Docker proxy API origin is not allowed");
  return target;
}

async function resolvePublicAddress(hostname: string, resolver: Resolver) {
  const ignoreNoRecords = (error: NodeJS.ErrnoException): string[] => {
    if (error.code === "ENODATA") return [];
    throw error;
  };
  const addresses = (
    await Promise.all([
      resolver.resolve4(hostname).catch(ignoreNoRecords),
      resolver.resolve6(hostname).catch(ignoreNoRecords)
    ])
  ).flat();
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

  return new Promise<unknown>((resolve, reject) => {
    const request = https.request(
      {
        // Connect to the verified DNS address, but authenticate TLS and set Host for the origin.
        hostname: address,
        servername: target.hostname,
        port: target.port || 443,
        path: target.pathname + target.search,
        agent: false,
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
      },
      (response) => {
        response.on("error", reject);
        if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
          response.destroy(new Error("Docker proxy API did not return a successful response"));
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
      }
    );
    request.on("error", reject);
    request.end(body);
  });
}

export async function fetchProxyApi(apiUrl: string, method: "GET" | "POST", params: string) {
  if (method !== "GET" && method !== "POST") throw new Error("Invalid Docker proxy API method");
  const target = requireAllowedProxyApiTarget(apiUrl);
  if (activeRequests >= MAX_ACTIVE_REQUESTS)
    throw new DockerProxyApiRequestError("Docker proxy API is busy");

  const resolver = new Resolver();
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
    throw new DockerProxyApiRequestError("Docker proxy API request failed");
  } finally {
    clearTimeout(deadline);
    activeRequests--;
    resolver.cancel();
  }
}

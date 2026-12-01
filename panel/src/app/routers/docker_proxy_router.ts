import Router from "@koa/router";
import { ROLE } from "../entity/user";
import { $t } from "../i18n";
import permission from "../middleware/permission";
import validator from "../middleware/validator";
import {
  getLegacyProxyConfig,
  isPanelManagedDockerProxy,
  previewLegacyProxyApi,
  saveLegacyProxyConfig
} from "../service/docker_proxy_legacy";
import RemoteRequest from "../service/remote_command";
import RemoteServiceSubsystem from "../service/remote_service";

const router = new Router({ prefix: "/docker/proxy" });
const admin = permission({ level: ROLE.ADMIN });
const nodeQuery = validator({ query: { daemonId: String } });
const instanceQuery = validator({ query: { daemonId: String, uuid: String } });

const textFields = {
  source: 8,
  protocol: 8,
  host: 253,
  username: 256,
  password: 1024,
  noProxy: 4096,
  apiUrl: 2048,
  apiMethod: 4,
  apiParams: 8192,
  apiFieldPath: 512
};

function proxyConfig(body: unknown): IGlobalInstanceDockerProxyConfig {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error($t("TXT_CODE_DOCKER_PROXY_INVALID_CONFIG"));
  }

  const fields = body as Record<string, unknown>;
  const config: Record<string, string | boolean | number> = {};
  for (const [name, maxLength] of Object.entries(textFields)) {
    if (!Object.prototype.hasOwnProperty.call(fields, name)) continue;
    const value = fields[name];
    if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u001f\u007f]/.test(value)) {
      throw new Error($t("TXT_CODE_DOCKER_PROXY_INVALID_CONFIG"));
    }
    config[name] = value;
  }
  for (const name of ["enabled", "authEnabled"]) {
    if (!Object.prototype.hasOwnProperty.call(fields, name)) continue;
    const value = fields[name];
    if (typeof value !== "boolean") throw new Error($t("TXT_CODE_DOCKER_PROXY_INVALID_CONFIG"));
    config[name] = value;
  }
  if (Object.prototype.hasOwnProperty.call(fields, "port")) {
    const port = fields.port;
    if (typeof port !== "number" || !Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error($t("TXT_CODE_DOCKER_PROXY_INVALID_CONFIG"));
    }
    config.port = port;
  }
  return config;
}

function remote(ctx: Router.RouterContext) {
  return new RemoteRequest(RemoteServiceSubsystem.getInstance(String(ctx.query.daemonId)));
}

const capabilities = new WeakMap<object, { until: number; result: Promise<boolean> }>();

function supportsNativeProxy(daemonId: string, node: RemoteRequest) {
  if (isPanelManagedDockerProxy(daemonId)) return Promise.resolve(false);
  const socket = node.rService?.socket;
  if (!socket) return Promise.resolve(false);
  const cached = capabilities.get(socket);
  if (socket.connected && node.rService?.available && cached && cached.until > Date.now()) {
    return cached.result;
  }
  const result = node.request<{ dockerProxyConfigVersion?: number }>("info/overview", {}, 5000)
    .then((info) => info?.dockerProxyConfigVersion === 1)
    .catch((error) => {
      if (capabilities.get(socket)?.result === result) capabilities.delete(socket);
      throw error;
    });
  capabilities.set(socket, { until: Date.now() + 15000, result });
  return result;
}

async function readOrSaveConfig(ctx: Router.RouterContext, instanceUuid?: string) {
  const node = remote(ctx);
  const daemonId = String(ctx.query.daemonId);
  const change = ctx.method === "PUT" ? proxyConfig(ctx.request.body) : undefined;
  ctx.set("Cache-Control", "no-store");
  if (!(await supportsNativeProxy(daemonId, node))) {
    ctx.body = change
      ? await saveLegacyProxyConfig(daemonId, change, instanceUuid)
      : await getLegacyProxyConfig(daemonId, instanceUuid);
    return;
  }
  const event = `docker_proxy/${change ? "set_" : ""}${instanceUuid ? "instance" : "node"}`;
  const data = instanceUuid ? { instanceUuid, ...(change ? { config: change } : {}) } : change ?? {};
  const config = await node.request<IGlobalDockerProxyPublicConfig>(event, data, 3500);
  ctx.body = {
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
    hasPassword: config.hasPassword === true,
    hasApiUrl: config.hasApiUrl === true,
    hasApiParams: config.hasApiParams === true
  };
}

router.get("/node", admin, nodeQuery, async (ctx) => {
  await readOrSaveConfig(ctx);
});

router.put("/node", admin, nodeQuery, async (ctx) => {
  await readOrSaveConfig(ctx);
});

router.get("/instance", admin, instanceQuery, async (ctx) => {
  await readOrSaveConfig(ctx, String(ctx.query.uuid));
});

router.put("/instance", admin, instanceQuery, async (ctx) => {
  await readOrSaveConfig(ctx, String(ctx.query.uuid));
});

router.post("/preview", admin, nodeQuery, async (ctx) => {
  const { apiUrl, apiMethod, apiParams } = proxyConfig(ctx.request.body);
  if (!apiUrl) throw new Error($t("TXT_CODE_DOCKER_PROXY_INVALID_CONFIG"));

  const node = remote(ctx);
  const options = { apiUrl, apiMethod, apiParams };
  const result = await supportsNativeProxy(String(ctx.query.daemonId), node)
    ? await node.request<{ paths: string[] }>("docker_proxy/api_preview", options, 12000)
    : await previewLegacyProxyApi(options);
  ctx.set("Cache-Control", "no-store");
  ctx.body = { paths: result.paths };
});

export default router;

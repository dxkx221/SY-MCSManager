import Router from "@koa/router";
import { ROLE } from "../entity/user";
import { $t } from "../i18n";
import permission from "../middleware/permission";
import validator from "../middleware/validator";
import RemoteRequest, { RemoteRequestTimeoutError } from "../service/remote_command";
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

async function readOrSaveConfig(ctx: Router.RouterContext, event: string, data: object) {
  const node = remote(ctx);
  try {
    const config = await node.request<IGlobalDockerProxyPublicConfig>(event, data, 3500);
    ctx.set("Cache-Control", "no-store");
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
  } catch (error) {
    if (error instanceof RemoteRequestTimeoutError && ctx.method === "GET") {
      const info = await node.request<{ dockerProxyConfigVersion?: number }>("info/overview", {}, 5000);
      if (!info.dockerProxyConfigVersion) throw new Error($t("TXT_CODE_DOCKER_PROXY_UPDATE_DAEMON"));
    }
    throw error;
  }
}

router.get("/node", admin, nodeQuery, async (ctx) => {
  await readOrSaveConfig(ctx, "docker_proxy/node", {});
});

router.put("/node", admin, nodeQuery, async (ctx) => {
  await readOrSaveConfig(ctx, "docker_proxy/set_node", proxyConfig(ctx.request.body));
});

router.get("/instance", admin, instanceQuery, async (ctx) => {
  await readOrSaveConfig(ctx, "docker_proxy/instance", { instanceUuid: String(ctx.query.uuid) });
});

router.put("/instance", admin, instanceQuery, async (ctx) => {
  await readOrSaveConfig(ctx, "docker_proxy/set_instance", {
    instanceUuid: String(ctx.query.uuid),
    config: proxyConfig(ctx.request.body)
  });
});

router.post("/preview", admin, nodeQuery, async (ctx) => {
  const { apiUrl, apiMethod, apiParams } = proxyConfig(ctx.request.body);
  if (!apiUrl) throw new Error($t("TXT_CODE_DOCKER_PROXY_INVALID_CONFIG"));

  const result = await remote(ctx).request<{ paths: string[] }>(
    "docker_proxy/api_preview",
    { apiUrl, apiMethod, apiParams },
    12000
  );
  ctx.set("Cache-Control", "no-store");
  ctx.body = { paths: result.paths };
});

export default router;

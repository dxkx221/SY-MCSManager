import RouterContext from "../entity/ctx";
import { $t } from "../i18n";
import { DockerProxyApiOriginError, DockerProxyApiRequestError } from "../service/docker_proxy_api";
import {
  getInstanceProxyConfig,
  getNodeProxyConfig,
  previewProxyApi,
  setInstanceProxyConfig,
  setNodeProxyConfig
} from "../service/docker_proxy_service";
import * as protocol from "../service/protocol";
import { routerApp } from "../service/router";
import InstanceSubsystem from "../service/system_instance";

function respondToProxyRequest(ctx: RouterContext, operation: () => unknown) {
  try {
    protocol.response(ctx, operation());
  } catch (error) {
    respondWithProxyError(ctx, error);
  }
}

function respondWithProxyError(ctx: RouterContext, error: unknown) {
  if (error instanceof DockerProxyApiOriginError) {
    return protocol.responseError(ctx, $t("TXT_CODE_DOCKER_PROXY_API_ORIGIN_NOT_ALLOWED"));
  }
  if (error instanceof DockerProxyApiRequestError) {
    return protocol.responseError(ctx, $t("TXT_CODE_DOCKER_PROXY_API_REQUEST_FAILED"));
  }
  protocol.responseError(ctx, $t("TXT_CODE_DOCKER_PROXY_INVALID_CONFIG"));
}

function requireInstanceUuid(value: unknown) {
  if (typeof value !== "string") throw new Error("Missing instance UUID");
  const instance = InstanceSubsystem.getInstance(value);
  if (
    !instance ||
    InstanceSubsystem.isGlobalInstance(instance) ||
    instance.config.processType !== "docker"
  ) {
    throw new Error("Invalid Docker instance");
  }
  return instance.instanceUuid;
}

// All docker_proxy events require the top-level session in auth_router.
routerApp.on("docker_proxy/node", (ctx) => {
  respondToProxyRequest(ctx, getNodeProxyConfig);
});

routerApp.on("docker_proxy/set_node", (ctx, data: unknown) => {
  respondToProxyRequest(ctx, () => setNodeProxyConfig(data));
});

routerApp.on("docker_proxy/instance", (ctx, data: { instanceUuid?: unknown } | undefined) => {
  respondToProxyRequest(ctx, () => getInstanceProxyConfig(requireInstanceUuid(data?.instanceUuid)));
});

routerApp.on(
  "docker_proxy/set_instance",
  (ctx, data: { instanceUuid?: unknown; config?: unknown } | undefined) => {
    respondToProxyRequest(ctx, () =>
      setInstanceProxyConfig(requireInstanceUuid(data?.instanceUuid), data?.config)
    );
  }
);

routerApp.on("docker_proxy/api_preview", async (ctx, data: unknown) => {
  try {
    protocol.response(ctx, await previewProxyApi(data));
  } catch (error) {
    respondWithProxyError(ctx, error);
  }
});

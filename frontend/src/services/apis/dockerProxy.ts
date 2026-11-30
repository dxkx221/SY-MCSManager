import { apiService } from "@/services/apiService";

export interface DockerProxyTarget {
  daemonId: string;
  uuid?: string;
}

type DockerProxyPreviewRequest = Pick<
  IGlobalInstanceDockerProxyConfig,
  "apiUrl" | "apiMethod" | "apiParams"
>;

function configUrl({ uuid }: DockerProxyTarget) {
  return `/api/docker/proxy/${uuid ? "instance" : "node"}`;
}

// Bypass the shared cache, whose keys include the request body.
export function getDockerProxy(target: DockerProxyTarget, signal: AbortSignal) {
  return apiService.subscribe<IGlobalDockerProxyPublicConfig>({
    url: configUrl(target),
    method: "GET",
    params: { ...target },
    forceRequest: true,
    timeout: 30000,
    signal
  });
}

export function saveDockerProxy(target: DockerProxyTarget, data: IGlobalInstanceDockerProxyConfig) {
  return apiService.subscribe<IGlobalDockerProxyPublicConfig>({
    url: configUrl(target),
    method: "PUT",
    params: { ...target },
    data,
    forceRequest: true,
    timeout: 30000
  });
}

export function previewDockerProxy(
  daemonId: string,
  data: DockerProxyPreviewRequest,
  signal: AbortSignal
) {
  return apiService.subscribe<{ paths: string[] }>({
    url: "/api/docker/proxy/preview",
    method: "POST",
    params: { daemonId },
    data,
    forceRequest: true,
    timeout: 30000,
    signal
  });
}

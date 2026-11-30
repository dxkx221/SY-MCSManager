export class DockerProxyConfig implements IGlobalInstanceDockerProxyConfig {
  enabled = false;
  source: "manual" | "api" = "manual";
  protocol: NonNullable<IGlobalInstanceDockerProxyConfig["protocol"]> = "http";
  host = "";
  port = 0;
  authEnabled = false;
  username = "";
  password = "";
  noProxy = "";
  apiUrl = "";
  apiMethod: "GET" | "POST" = "GET";
  apiParams = "";
  apiFieldPath = "";
}

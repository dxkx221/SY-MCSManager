// @Entity
export default class SystemConfig {
  // HTTP service port, IP and path prefix
  httpPort: number = 23333;
  httpIp: string = "";
  prefix: string = "";

  // reverse proxy mode
  reverseProxyMode: boolean = false;
  // reverse proxy header
  reverseProxyHeader: string = "X-Real-IP";

  // data transfer port
  dataPort: number = 23334;

  // Distributed forwarding mode
  forwardType: number = 1;

  // Whether to allow cross-domain requests
  crossDomain: boolean = false;

  // 多前端场景下，允许 SSO 回跳的域名白名单（逗号分隔，可含协议）。
  // 留空时只允许与当前请求同源的地址，防止开放重定向。
  // 示例：fe1.mcszy.cn,fe2.mcszy.cn
  allowedSsoOrigins: string = "";

  // ===== 多前端共享会话 =====
  // 会话签名密钥。固定后进程重启、以及多个前端进程之间可以共享同一份会话。
  // 留空则每次启动随机生成（旧行为，重启即掉线）。
  sessionSecret: string = "";
  // 会话 Cookie 名称。多个前端必须一致，否则用户在每个域名下各有一份会话。
  sessionKey: string = "";
  // 会话 Cookie 作用域。设置为 .mcszy.cn 这类父域后，所有前端子域共享同一份登录态。
  // 留空表示只对当前域名生效。
  sessionCookieDomain: string = "";
  // 同一账号是否只允许一处在线（登录一处，其它前端/设备上的会话立即失效）
  singleSessionEnabled: boolean = true;

  // Whether to use Gzip compression for HTTP return information
  gzip: boolean = false;

  // Maximum simultaneous compression tasks
  maxCompress: number = 1;

  // Maximum simultaneous download tasks
  maxDownload: number = 10;

  // Decompression implementation form
  zipType: number = 1;

  // TOTP drift tolerance, in steps (30 seconds)
  totpDriftToleranceSteps: number = 0;

  // Login times IP limit
  loginCheckIp: boolean = true;

  // login Copyright Information
  loginInfo: string = "";

  // Whether to open the file management function for ordinary users
  canFileManager = true;

  // Whether to allow template-based instance reset, which may pose a security risk.
  // If you use Docker and need commercial functionality, you can try turning this feature on and testing it.
  allowUsePreset = false;

  // Panel display language
  language = "en_us";

  // Quick installation address
  presetPackAddr = "https://script.mcsmanager.com/market-v2.json";

  // Redis address (Experimental Features)
  redisUrl = "";

  // Whether to allow users to edit the start & update command of Docker instances
  allowChangeCmd = false;

  // This option determines whether the entire panel can use an API key.
  // If set to fail, even if the user has already generated an API key,
  // they will no longer be able to use it.
  // "ONLY_ADMIN" 表示只有管理员账号可以用 API Key，普通用户即便生成了也被拒绝。
  enableApiKey: boolean | "ONLY_ADMIN" = false;

  // -----
  // After it is enabled, you can connect to the redeem.mcsmanager.com platform
  // to sell instances based on redeem
  // (this feature may not be available in some countries)
  businessMode = false;
  businessId = "";
  panelId = "";
  registerCode = "";
  // -----

  // SSO / OpenID Connect / OAuth 2.0
  ssoEnabled = false;
  ssoType: "oidc" | "oauth2" = "oidc";
  ssoOnlyMode = false;
  ssoAutoRedirect = false;
  ssoProviderName = "";
  ssoIconUrl = "";
  // OIDC-specific
  ssoIssuer = "";
  // OAuth 2.0-specific
  ssoAuthorizeUrl = "";
  ssoTokenUrl = "";
  ssoUserinfoUrl = "";
  ssoUserIdField = "id";
  ssoScopes = "";
  // Shared
  ssoClientId = "";
  ssoClientSecret = "";
  // SSO 回调地址。**这是唯一完全可信的来源**：一旦配置，登录流程只用它，
  // 不再从请求头推导（见 sso_service.getCallbackUrl 的注释）。
  ssoCallbackUrl = "";
  // 多前端场景下允许作为 SSO 回调主机名的白名单（逗号分隔，形如
  // "mcsm.example.com,mcsm2.example.com:8443"）。
  // 只有在 reverseProxyMode 打开且 Host 命中该名单时，才采信
  // X-Forwarded-Host / Host 来拼回调地址；否则一律拒绝并要求显式配置。
  ssoAllowedRedirectHosts = "";

  // SMTP email configuration for registration verification
  smtpEnabled = false;
  smtpHost = "";
  smtpPort = 587;
  smtpSecure = false;
  smtpUser = "";
  smtpPass = "";
  smtpFrom = "";

  // Whether to enable public registration
  publicRegister = false;

  // Terminal top marquee / notice text
  terminalMarqueeText = "";

  // Brand / basic info
  brandName = "神之翼工作室";
  brandOwner = "神之翼工作室";
  brandEmail = "";
  brandGithub = "";
  brandWebsite = "";

  // Whether to enable SSL/TLS (HTTPS)
  ssl = false;
  // SSL certificate file path (.pem)
  sslPemPath = "";
  // SSL private key file path (.key)
  sslKeyPath = "";
}

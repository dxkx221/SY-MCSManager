import * as oidc from "openid-client";
import Koa from "koa";
import { systemConfig } from "../setting";
import { logger } from "./log";
import crypto from "crypto";

// ─── OIDC Cache ───

let cachedConfig: oidc.Configuration | null = null;
let cachedIssuer = "";

export async function getOIDCConfig(): Promise<oidc.Configuration> {
  if (!systemConfig) throw new Error("System config not initialized");
  if (!systemConfig.ssoEnabled) throw new Error("SSO is not enabled");
  if (!systemConfig.ssoIssuer || !systemConfig.ssoClientId || !systemConfig.ssoClientSecret) {
    throw new Error("SSO configuration is incomplete");
  }

  if (cachedConfig && cachedIssuer === systemConfig.ssoIssuer) {
    return cachedConfig;
  }

  try {
    const issuerUrl = new URL(systemConfig.ssoIssuer);
    cachedConfig = await oidc.discovery(issuerUrl, systemConfig.ssoClientId, systemConfig.ssoClientSecret);
    cachedIssuer = systemConfig.ssoIssuer;
    logger.info("[SSO] OIDC discovery completed for: " + systemConfig.ssoIssuer);
    return cachedConfig;
  } catch (err: any) {
    cachedConfig = null;
    cachedIssuer = "";
    logger.error("[SSO] OIDC discovery failed: " + err.message);
    throw new Error("OIDC discovery failed. Check server logs for details.");
  }
}

export function clearOIDCCache() {
  cachedConfig = null;
  cachedIssuer = "";
}

export async function verifyIssuer(issuer: string, clientId: string, clientSecret: string): Promise<void> {
  try {
    const issuerUrl = new URL(issuer);
    await oidc.discovery(issuerUrl, clientId, clientSecret);
  } catch (err: any) {
    logger.error("[SSO] Issuer verification failed: " + err.message);
    throw new Error(`SSO Issuer verification failed: unable to reach ${issuer}/.well-known/openid-configuration`);
  }
}

// ─── Crypto helpers ───

export function generateState(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function generateNonce(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function generateCodeVerifier(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function generateCodeChallenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

// ─── Build Authorization URL (OIDC + OAuth 2.0) ───

export async function buildAuthorizationUrl(
  state: string,
  nonce: string,
  codeVerifier: string,
  ctx?: Koa.ParameterizedContext,
  redirectUri?: string
): Promise<string> {
  if (!systemConfig) throw new Error("System config not initialized");
  // 优先使用调用方传入的（已 pin 到 session 的）回调地址，避免这里再次从请求头推导
  const callbackUrl = redirectUri || getCallbackUrl(ctx);
  const codeChallenge = generateCodeChallenge(codeVerifier);

  if (systemConfig.ssoType === "oauth2") {
    if (!systemConfig.ssoAuthorizeUrl) throw new Error("OAuth 2.0 Authorize URL is not configured");
    const url = new URL(systemConfig.ssoAuthorizeUrl);
    url.searchParams.set("client_id", systemConfig.ssoClientId);
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    const scopes = systemConfig.ssoScopes?.trim() || "read:user";
    url.searchParams.set("scope", scopes);
    return url.href;
  }

  // OIDC mode
  const config = await getOIDCConfig();
  const scopes = systemConfig.ssoScopes?.trim() || "openid profile";
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: callbackUrl,
    scope: scopes,
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: "S256"
  });
  return url.href;
}

// ─── OIDC Callback Handler ───

export async function handleOIDCCallback(
  callbackUrl: URL,
  expectedState: string,
  expectedNonce: string,
  codeVerifier: string
): Promise<{ sub: string; claims: Record<string, unknown> }> {
  const config = await getOIDCConfig();

  const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
    pkceCodeVerifier: codeVerifier,
    expectedState,
    expectedNonce,
    idTokenExpected: true
  });

  const claims = tokens.claims();
  if (!claims || !claims.sub) {
    throw new Error("Invalid id_token: missing sub claim");
  }

  return {
    sub: String(claims.sub),
    claims: claims as Record<string, unknown>
  };
}

// ─── OAuth 2.0 Callback Handler ───

async function oauth2TokenExchange(
  code: string,
  codeVerifier: string,
  redirectUri: string
): Promise<string> {
  if (!systemConfig) throw new Error("System config not initialized");
  if (!systemConfig.ssoTokenUrl) throw new Error("OAuth 2.0 Token URL is not configured");

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: systemConfig.ssoClientId,
    client_secret: systemConfig.ssoClientSecret,
    code_verifier: codeVerifier
  });

  const res = await fetch(systemConfig.ssoTokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json"
    },
    body: body.toString()
  });

  if (!res.ok) {
    const text = await res.text();
    logger.error(`[SSO] OAuth 2.0 token exchange failed (${res.status}): ${text}`);
    throw new Error(`OAuth 2.0 token exchange failed: ${res.status}`);
  }

  const data = await res.json();
  const accessToken = data.access_token;
  if (!accessToken) {
    throw new Error("OAuth 2.0 token response missing access_token");
  }
  return String(accessToken);
}

async function oauth2Userinfo(accessToken: string): Promise<Record<string, unknown>> {
  if (!systemConfig) throw new Error("System config not initialized");
  if (!systemConfig.ssoUserinfoUrl) throw new Error("OAuth 2.0 Userinfo URL is not configured");

  const res = await fetch(systemConfig.ssoUserinfoUrl, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json"
    }
  });

  if (!res.ok) {
    const text = await res.text();
    logger.error(`[SSO] OAuth 2.0 userinfo failed (${res.status}): ${text}`);
    throw new Error(`OAuth 2.0 userinfo request failed: ${res.status}`);
  }

  return (await res.json()) as Record<string, unknown>;
}

export async function handleOAuth2Callback(
  code: string,
  codeVerifier: string,
  ctx?: Koa.ParameterizedContext,
  redirectUri?: string
): Promise<{ sub: string; claims: Record<string, unknown> }> {
  if (!systemConfig) throw new Error("System config not initialized");

  // 与 /authorize 阶段 pin 在 session 里的值保持一致，绝不在交换阶段重新推导
  const callbackUrl = redirectUri || getCallbackUrl(ctx);
  const accessToken = await oauth2TokenExchange(code, codeVerifier, callbackUrl);
  const userinfo = await oauth2Userinfo(accessToken);

  const idField = systemConfig.ssoUserIdField || "id";
  const userId = userinfo[idField];
  if (userId == null || userId === "") {
    throw new Error(`OAuth 2.0 userinfo response missing field: ${idField}`);
  }

  const sub = `oauth2:${String(userId)}`;
  logger.info(`[SSO] OAuth 2.0 userinfo resolved: ${idField}=${userId}`);

  return { sub, claims: userinfo };
}

// ─── Shared Utilities ───

/**
 * 计算 SSO 回调（redirect_uri）地址。
 *
 * 安全要点：**绝不无条件信任请求头**。
 *
 * 旧实现只要没配 ssoCallbackUrl，就直接拿 `X-Forwarded-Proto` / `X-Forwarded-Host`
 * / `Host` 拼出 `redirect_uri`，而这两处请求头在反向代理配置不严时是客户端可控的。
 * 攻击链：未登录攻击者构造一条 /api/auth/sso/authorize?…（伪造 Host 为 evil.com）
 * 发给受害者 → IdP 把授权码发到 evil.com → 攻击者拿到 code 后，再用自己的
 * 伪造 Host 请求面板 /callback，面板用同一个"由请求头推出"的 redirect_uri 去换
 * token，正好与 IdP 那边记录的一致 → 交换成功 → 攻击者在自己会话里以受害者身份登录。
 * 即：**账号接管**。（上游 10.21 修复的正是这条链）
 *
 * 现在的取值顺序：
 *   1. 显式配置的 ssoCallbackUrl（唯一完全可信来源）；
 *   2. 反向代理模式 且 Host 命中 ssoAllowedRedirectHosts 白名单时，才采信转发头；
 *   3. 其余情况直接抛错（fail closed），提示管理员显式配置。
 */
export function getCallbackUrl(ctx?: Koa.ParameterizedContext): string {
  if (!systemConfig) throw new Error("System config not initialized");

  if (systemConfig.ssoCallbackUrl) return systemConfig.ssoCallbackUrl;

  const prefix = systemConfig.prefix || "";

  const allowList = String(systemConfig.ssoAllowedRedirectHosts || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (ctx && systemConfig.reverseProxyMode && allowList.length > 0) {
    const proto = (ctx.get("X-Forwarded-Proto") || "https").split(",")[0].trim().toLowerCase();
    const host = (ctx.get("X-Forwarded-Host") || ctx.get("Host") || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    if (proto !== "http" && proto !== "https") {
      throw new Error("SSO 回调协议非法（仅允许 http/https）");
    }
    if (host && allowList.includes(host)) {
      return `${proto}://${host}${prefix}/api/auth/sso/callback`;
    }
    throw new Error(
      "SSO 回调主机不在白名单内：请检查 ssoAllowedRedirectHosts 配置（当前来源：${host}）".replace(
        "${host}",
        host || "(空)"
      )
    );
  }

  throw new Error(
    "SSO 回调地址未配置：请设置 ssoCallbackUrl；多前端场景请在开启 reverseProxyMode 后配置 ssoAllowedRedirectHosts 白名单"
  );
}

/**
 * 校验 ssoCallbackUrl 是否合法：绝对 http(s) 地址、不含 query/fragment、
 * 路径必须以 /api/auth/sso/callback 结尾。
 * 在设置保存时调用，避免把错误值存进去后登录链路才炸。
 */
export function validateSsoCallbackUrl(value: string): void {
  if (!value) return;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("ssoCallbackUrl 必须是合法的绝对 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("ssoCallbackUrl 仅支持 http / https");
  }
  if (url.search || url.hash) {
    throw new Error("ssoCallbackUrl 不能包含查询参数或片段");
  }
  if (!url.pathname.replace(/\/+$/, "").endsWith("/api/auth/sso/callback")) {
    throw new Error("ssoCallbackUrl 的路径必须以 /api/auth/sso/callback 结尾");
  }
}

/** 校验 ssoAllowedRedirectHosts：裸 host[:port]，不允许协议/路径 */
export function validateSsoAllowedRedirectHosts(value: string): void {
  if (!value) return;
  for (const raw of value.split(",")) {
    const item = raw.trim();
    if (!item) continue;
    if (/[/\\]/.test(item) || item.includes("://") || item.includes("?") || item.includes("#")) {
      throw new Error(`ssoAllowedRedirectHosts 只接受裸 host[:port]，非法项：${item}`);
    }
  }
}

/**
 * 返回给未登录访客的公开 SSO 配置。
 *
 * 这里绝对不要返回 null。`middleware/protocol.ts` 把 null / false / undefined
 * 的响应体一律当成"处理失败"，改写成 500 + data:null。于是"SSO 未启用"这个
 * 完全正常的状态会变成一条假的服务器错误 —— 每加载一次登录页就产生一条，
 * 前端还得靠 catch 吞掉。未启用时返回 enabled:false 的对象，语义清楚，
 * 也不会被框架的空响应规则误伤。
 */
export function getPublicSsoConfig() {
  if (!systemConfig?.ssoEnabled) {
    return {
      enabled: false,
      onlyMode: false,
      autoRedirect: false,
      providerName: "",
      iconUrl: ""
    };
  }
  return {
    enabled: systemConfig.ssoEnabled,
    onlyMode: systemConfig.ssoOnlyMode,
    autoRedirect: systemConfig.ssoAutoRedirect,
    providerName: systemConfig.ssoProviderName,
    iconUrl: systemConfig.ssoIconUrl
  };
}

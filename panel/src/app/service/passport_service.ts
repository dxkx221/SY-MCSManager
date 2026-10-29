import Koa from "koa";
import { GlobalVariable } from "mcsmanager-common";
import { authenticator } from "otplib";
import QRCode from "qrcode";
import { ROLE, User } from "../entity/user";
import { $t } from "../i18n";
import { systemConfig } from "../setting";
import { checkSafeName } from "../utils/safe";
import {
  IP_BAN_DURATION_MS,
  IpFailureRecord,
  registerFailureAttempt,
  resetFailure
} from "./login_ban";
import { logger } from "./log";
import { timeUuid } from "./password";
import userSystem from "./user_service";

export const BAN_IP_COUNT = "banip";
export const LOGIN_FAILED_KEY = "loginFailed";
export const ILLEGAL_ACCESS_KEY = "illegalAccess";
export const LOGIN_COUNT = "loginCount";
export const LOGIN_FAILED_COUNT_KEY = "loginFailedCount";

export function login(
  ctx: Koa.ParameterizedContext,
  userName: string,
  passWord: string,
  twoFACode?: string
): string {
  // record the number of login requests
  GlobalVariable.set(LOGIN_COUNT, GlobalVariable.get(LOGIN_COUNT, 0) + 1);
  const ip = getLoginIp(ctx);
  // check user information
  try {
    const totpDriftToleranceSteps = systemConfig?.totpDriftToleranceSteps || 0;
    userSystem.checkUser({ userName, passWord }, twoFACode, totpDriftToleranceSteps);

    // Session Session state changes to logged in
    // （失败计数在 loginSuccess 里统一重置，兼容密码登录与 SSO 两条路径）
    return loginSuccess(ctx, userName);
  } catch (err) {
    // record the number of login failures
    GlobalVariable.set(LOGIN_FAILED_COUNT_KEY, GlobalVariable.get(LOGIN_FAILED_COUNT_KEY, 0) + 1);
    if (ctx.session) {
      ctx.session["login"] = null;
      ctx.session["token"] = null;
      ctx.session.save();
    }
    logger.info(`[LOGIN] IP: ${ip}, Try login ${userName} failed!`);
    throw err;
  }
}

export function loginSuccess(ctx: Koa.ParameterizedContext, userName: string) {
  const ip = getLoginIp(ctx);
  const user = userSystem.getUserByUserName(userName);
  if (!user) throw new Error($t("TXT_CODE_router.login.nameOrPassError"));
  if (!ctx.session) throw new Error("Session is Null!");
  if (user.accountExpiresAt && user.accountExpiresAt <= Date.now()) throw new Error("Account has expired");
  if (user.force2FA && !user.open2FA) throw new Error("Two-factor authentication is required for this account");
  if (user.loginIpWhitelist.length && !user.loginIpWhitelist.includes(ip)) throw new Error("This IP address is not allowed to sign in");

  // 认证完全成功后，重置该 IP 的失败计数。
  // 放在所有校验之后：只有真正登录成功才清零，账号过期/需 2FA 等情况不计入"成功"。
  // 密码登录与 SSO 都汇聚到这里，因此两条路径行为一致。
  const ipMap = GlobalVariable.get(LOGIN_FAILED_KEY);
  if (ipMap) resetFailure(ipMap, ip || "");

  user.loginTime = new Date().toLocaleString();
  // 单点登录：每次登录都刷新该账号的会话标识。
  // 旧会话（其它前端 / 其它设备 / 同一浏览器的另一个标签）在下一次请求时会因
  // epoch 不匹配而被踢下线，从而只保留最后一次登录的那一处。
  const sessionEpoch = timeUuid();
  ctx.session["epoch"] = sessionEpoch;
  userSystem.edit(user.uuid, { sessionEpoch, loginTime: user.loginTime });
  ctx.session["login"] = true;
  ctx.session["userName"] = userName;
  ctx.session["uuid"] = user.uuid;
  ctx.session["role"] = user.permission === 10 ? ROLE.ADMIN : ROLE.USER;
  ctx.session["token"] = timeUuid();
  ctx.session.save();

  logger.info($t("TXT_CODE_42036f92"));
  logger.info(`[LOGIN] IP: ${ip} Login ${userName} successful!`);
  logger.info($t("TXT_CODE_42036f92"));

  return String(ctx.session["token"]);
}

export function getLoginIp(ctx: Koa.ParameterizedContext) {
  return ctx.ip ?? "";
}

export async function bind2FA(ctx: Koa.ParameterizedContext) {
  if (!ctx.session) throw new Error("Session is Null!");
  const userName = ctx.session["userName"];
  const user = userSystem.getUserByUserName(userName);
  if (!user) throw new Error("User is Null!");
  try {
    const secret = authenticator.generateSecret();
    const qrCode = await QRCode.toDataURL(
      authenticator.keyuri(userName, "MCSManager Panel", secret)
    );
    userSystem.edit(user.uuid, { secret, open2FA: false });
    return qrCode;
  } catch (err) {
    user.secret = "";
  }
}

export async function confirm2FaQRCode(userUuid: string, isEnable: boolean) {
  await userSystem.edit(userUuid, {
    open2FA: isEnable
  });
}

export function check(ctx: Koa.ParameterizedContext) {
  if (!ctx.session) return false;
  if (ctx.session["login"] && ctx.session["userName"] && ctx.session["token"]) return true;
  return false;
}

export function logout(ctx: Koa.ParameterizedContext): boolean {
  if (!ctx.session) return false;
  ctx.session["login"] = null;
  ctx.session["userName"] = null;
  ctx.session["uuid"] = null;
  ctx.session["token"] = null;
  ctx.session.maxAge = 0;
  ctx.session.save();
  return true;
}

export async function register(
  ctx: Koa.ParameterizedContext,
  userName: string,
  passWord: string,
  permission: number
) {
  let f = true;
  // Check for duplicate usernames.
  userSystem.objects.forEach((user) => {
    if (user && user.userName == userName) f = false;
  });
  if (f) {
    // Next. UUID and other data will be automatically generated.
    const { uuid } = await userSystem.create({
      userName,
      passWord,
      permission
    });

    return {
      uuid,
      userName,
      permission
    };
  }
  return false;
}

export function getUserPermission(ctx: Koa.ParameterizedContext): number {
  let user: User | undefined | null = undefined;
  if (isApiRequest(ctx)) {
    user = getUuidByApiKey(getApiKey(ctx));
  } else {
    user = userSystem.getInstance(ctx.session?.["uuid"] || "");
  }
  if (!user) return 0;
  return user.permission ?? 0;
}

export function getUserNameBySession(ctx: Koa.ParameterizedContext): string {
  if (isApiRequest(ctx)) {
    const user = getUuidByApiKey(getApiKey(ctx));
    return user ? user.userName : "";
  }
  return ctx.session?.["userName"];
}

export function getUserFromCtx(ctx: Koa.ParameterizedContext) {
  try {
    if (isApiRequest(ctx)) {
      const user = getUuidByApiKey(getApiKey(ctx));
      return user || undefined;
    }
    return userSystem.getInstance(ctx.session?.["uuid"] || "") || undefined;
  } catch (error) {
    return undefined;
  }
}

export function getUserUuid(ctx: Koa.ParameterizedContext): string {
  if (isApiRequest(ctx)) {
    const user = getUuidByApiKey(getApiKey(ctx));
    if (user && user.uuid) {
      return user.uuid;
    } else {
      return "";
    }
  }
  return ctx.session?.["uuid"] || "";
}

export function getToken(ctx: Koa.ParameterizedContext): string {
  return ctx.session?.["token"] || "";
}

export function isAjax(ctx: Koa.ParameterizedContext) {
  return (
    ctx.header["x-requested-with"] &&
    ctx.header["x-requested-with"].toString().toLocaleLowerCase() === "xmlhttprequest"
  );
}

export function checkBanIp(ctx: Koa.ParameterizedContext) {
  if (!GlobalVariable.map.has(LOGIN_FAILED_KEY)) GlobalVariable.set(LOGIN_FAILED_KEY, {});
  // This IpMap also needs to be used when logging in
  const ipMap: Record<string, IpFailureRecord> = GlobalVariable.get(LOGIN_FAILED_KEY);

  const ip = getLoginIp(ctx);

  const { decision, newlyBanned } = registerFailureAttempt(ipMap, ip, {
    loginCheckIp: systemConfig?.loginCheckIp === true
  });

  if (newlyBanned) {
    // record the number of bans
    GlobalVariable.set(BAN_IP_COUNT, GlobalVariable.get(BAN_IP_COUNT, 0) + 1);

    // 封禁到期后清理。关键点：先快照当前记录，
    // 定时器触发时只有记录未被新的封禁覆盖才删除，
    // 避免陈旧定时器把同一 IP 的新封禁一并抹掉。
    const bannedRecord = ipMap[ip];
    setTimeout(() => {
      if (ipMap[ip] === bannedRecord) delete ipMap[ip];
      GlobalVariable.set(BAN_IP_COUNT, Math.max(0, GlobalVariable.get(BAN_IP_COUNT, 1) - 1));
    }, IP_BAN_DURATION_MS);
  }

  return decision === "allow";
}

export function getUuidByApiKey(unsafeApiKey: string) {
  // Validate apiKey: only A-Z, a-z, 0-9 are allowed
  if (!checkSafeName(unsafeApiKey)) return null;
  const pageData = userSystem.getQueryWrapper().selectPage(
    {
      apiKey: unsafeApiKey
    },
    1,
    1
  );
  if (pageData.total === 1) {
    return pageData.data[0];
  }
  return null;
}

export function isApiRequest(ctx: Koa.ParameterizedContext) {
  return ctx.query.apikey || ctx.request?.header["x-request-api-key"] ? true : false;
}

export function getApiKey(ctx: Koa.ParameterizedContext) {
  return String(ctx.query.apikey || ctx.request?.header["x-request-api-key"] || "");
}

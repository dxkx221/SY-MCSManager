import Koa from "koa";
import { GlobalVariable } from "mcsmanager-common";
import { ROLE } from "../entity/user";
import { $t } from "../i18n";
import { getUuidByApiKey, ILLEGAL_ACCESS_KEY, isAjax, logout } from "../service/passport_service";
import userSystem from "../service/user_service";
import { systemConfig } from "../setting";
import { checkSafeName } from "../utils/safe";
import collaborationService from "../service/collaboration_service";

function requiredStaffPermission(ctx: Koa.ParameterizedContext): string | null {
  const path = ctx.path;
  if (path.startsWith("/api/collaboration/roles") || path.startsWith("/api/collaboration/staff")) return "users.manage";
  if (path.startsWith("/api/collaboration/audit")) return "audit.view";
  if (path.startsWith("/api/social/moderation")) return "social.moderate";
  if (path.startsWith("/api/collaboration/approvals")) return "approvals.review";
  if (path.startsWith("/api/auth/search")) return "users.view";
  if (path === "/api/auth" && ctx.method !== "GET") return "users.manage";
  if (path.startsWith("/api/service")) return ctx.method === "GET" ? "nodes.view" : "nodes.manage";
  if (path.startsWith("/api/redeem/plans")) return "plans.manage";
  if (path.startsWith("/api/redeem")) return ctx.method === "GET" ? "redeem.view" : "redeem.manage";
  if (path.startsWith("/api/overview/operation_logs")) return "audit.view";
  if (path.startsWith("/api/overview")) return "dashboard.view";
  if (path.startsWith("/api/settings")) return "settings.manage";
  if (path.startsWith("/api/environment") || path.startsWith("/api/java")) return "nodes.manage";
  if (path.startsWith("/api/instance")) return ctx.method === "GET" ? "instances.view" : "instances.configure";
  return null;
}

/**
 * @description Request speed limit, 8 requests per second
 */
function requestSpeedLimit(ctx: Koa.ParameterizedContext) {
  const SESSION_REQ_TIMES = "SESSION_REQ_TIMES";
  const MAX_REQUESTS_PER_SECOND = 8;
  const WINDOW_SIZE = 1000;
  const currentTime = new Date().getTime();
  if (!ctx.session) return false;
  let requestTimes: number[] = ctx.session[SESSION_REQ_TIMES] || [];
  requestTimes = requestTimes.filter((time) => currentTime - time < WINDOW_SIZE);
  if (requestTimes.length >= MAX_REQUESTS_PER_SECOND) {
    return false;
  }
  requestTimes.push(currentTime);
  ctx.session[SESSION_REQ_TIMES] = requestTimes;
  return true;
}

// Failed callback
export function verificationFailed(ctx: Koa.ParameterizedContext) {
  ctx.status = 403;
  ctx.body = `${$t("TXT_CODE_permission.forbidden")}`;
}

function tokenError(ctx: Koa.ParameterizedContext) {
  ctx.status = 403;
  ctx.body = `${$t("TXT_CODE_permission.forbiddenTokenError")}`;
}

function ajaxError(ctx: Koa.ParameterizedContext) {
  ctx.status = 403;
  ctx.body = `${$t("TXT_CODE_permission.xmlhttprequestError")}`;
}

function apiError(ctx: Koa.ParameterizedContext) {
  ctx.status = 403;
  ctx.body = `${$t("TXT_CODE_permission.apiError")}`;
}

function disabledApiKey(ctx: Koa.ParameterizedContext) {
  ctx.status = 403;
  ctx.body = `The administrator has disabled the use of the API key. 
Please contact the administrator and set "enableApiKey" to "true" in the configuration file to enable normal use of the API endpoints.`;
}

function tooFast(ctx: Koa.ParameterizedContext) {
  ctx.status = 500;
  ctx.body = `${$t("TXT_CODE_permission.tooFast")}`;
}

interface IPermissionCfg {
  token?: boolean;
  level?: number | null;
  speedLimit?: boolean;
}

// Basic user permission middleware
export default (parameter: IPermissionCfg) => {
  return async (ctx: Koa.ParameterizedContext, next: Function) => {
    if (
      (parameter.speedLimit == null || parameter.speedLimit === true) &&
      Number(parameter.level) < 10
    ) {
      // Request speed check
      if (!requestSpeedLimit(ctx)) {
        return tooFast(ctx);
      }
    }

    // If it is an API request, perform API-level permission judgment
    const key = ctx.request?.header["x-request-api-key"] || ctx.query.apikey;
    if (key) {
      const enableApiKey = systemConfig?.enableApiKey || false;
      if (!enableApiKey) return disabledApiKey(ctx);

      // Validate apiKey: only A-Z, a-z, 0-9 are allowed
      const apiKey = String(key);
      if (!checkSafeName(apiKey)) {
        return apiError(ctx);
      }

      const user = getUuidByApiKey(apiKey);
      // ONLY_ADMIN 模式：非管理员即便持有合法 API Key 也一律拒绝
      if (user && enableApiKey === "ONLY_ADMIN" && user.permission < ROLE.ADMIN)
        return disabledApiKey(ctx);
      const requiredCapability = Number(parameter.level) >= 10 && user?.staffRoleId ? requiredStaffPermission(ctx) : null;
      if (
        user &&
        user.permission >= Number(parameter.level) &&
        (!requiredCapability || collaborationService.userHasStaffPermission(user, requiredCapability))
      ) {
        return await next();
      } else {
        return apiError(ctx);
      }
    }

    // If the route requires Token verification, it will be verified, the default is automatic verification
    if (parameter.token !== false) {
      if (!isAjax(ctx)) return ajaxError(ctx);
      const requestToken = ctx.query.token;
      const realToken = ctx.session?.["token"];
      if (requestToken !== realToken) {
        return tokenError(ctx);
      }
    }

    // If the permission attribute is a number, the permission determination is automatically executed
    if (!isNaN(parseInt(String(parameter.level)))) {
      // The most basic authentication decision
      if (ctx.session?.["login"] === true && ctx.session["uuid"] && ctx.session["userName"]) {
        const user = userSystem.getInstance(ctx.session["uuid"]);

        // ban check
        if (user && user.permission < 0) {
          return logout(ctx);
        }

        // Judgment of permissions for ordinary users and administrative users
        const requiredCapability = Number(parameter.level) >= 10 && user?.staffRoleId ? requiredStaffPermission(ctx) : null;
        if (
          user &&
          user.permission >= Number(parameter.level) &&
          (!requiredCapability || collaborationService.userHasStaffPermission(user, requiredCapability))
        ) {
          return await next();
        }
      }
      // END: to verificationFailed()
    } else {
      return await next();
    }

    // record the number of unauthorized access
    GlobalVariable.set(ILLEGAL_ACCESS_KEY, GlobalVariable.get(ILLEGAL_ACCESS_KEY, 0) + 1);
    return verificationFailed(ctx);
  };
};

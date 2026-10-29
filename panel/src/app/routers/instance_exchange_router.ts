import Router from "@koa/router";
import Koa from "koa";
import { toNumber, toText } from "mcsmanager-common";
import { ROLE } from "../entity/user";
import { $t } from "../i18n";
import permission from "../middleware/permission";
import validator from "../middleware/validator";
import {
  buyOrRenewInstance,
  getNodeStatus,
  parseUserName,
  queryInstanceByUserId,
  RequestAction,
  requestUseRedeem
} from "../service/exchange_service";
import { logger } from "../service/log";
import { loginSuccess } from "../service/passport_service";
import UserSSOService from "../service/user_sso_service";
import { systemConfig } from "../setting";
import { execWithMutexId } from "../utils/sync";

const router = new Router({ prefix: "/exchange" });

router.post(
  "/",
  permission({ level: ROLE.ADMIN }),
  validator({
    body: {
      request_action: String
    }
  }),
  async (ctx) => {
    try {
      const requestAction = toText(ctx.request.body.request_action) as RequestAction;
      const params = ctx.request.body.data ?? {};
      logger.info("Get exchange request, action: %s, params: %j", requestAction, params);
      if (requestAction === RequestAction.PING) {
        ctx.body = await getNodeStatus(params);
        return;
      }
      if ([RequestAction.RENEW, RequestAction.BUY].includes(requestAction)) {
        ctx.body = await buyOrRenewInstance(requestAction, params);
        return;
      }
      if (requestAction === RequestAction.QUERY_INSTANCE) {
        ctx.body = await queryInstanceByUserId(params);
        return;
      }
      if (requestAction === RequestAction.SSO_TOKEN) {
        ctx.body = UserSSOService.generateSSOToken(parseUserName(params?.username));
        return;
      }
    } catch (err) {
      logger.error("Exchange request error: " + err);
      ctx.body = err;
    }
  }
);

/**
 * 安全：校验 SSO 回跳地址。
 *
 * 旧实现直接把 query 里的 origin 解码后拼进 ctx.redirect()，且 loginSuccess()
 * 在跳转之前就执行了 —— 攻击者构造一条 /api/instance_exchange/sso?origin=https://evil.com
 * 的链接发给受害者，受害者点开后会带着"已在 evil.com"，同时面板已为受害者建立登录态，
 * 形成开放重定向 + 会话固定组合。
 *
 * 修复：origin 只允许
 *   1) 与本次请求同源（用户是从哪个前端域名进来的，就回哪个）；
 *   2) 或命中 systemConfig.allowedSsoOrigins 里显式配置的域名（多前端场景）。
 * 其余一律回落到请求同源，绝不跳转到外部站点。
 */
function resolveSafeOrigin(ctx: Koa.ParameterizedContext): string {
  const raw = decodeURIComponent(String(ctx.request.query.origin ?? "")).trim();
  const selfOrigin = `${ctx.protocol}://${ctx.host}`;

  if (!raw) return selfOrigin;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return selfOrigin;
  }

  // 只允许 http / https
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return selfOrigin;
  // 禁止带账号信息的 URL（http://user@evil.com 这类混淆写法）
  if (parsed.username || parsed.password) return selfOrigin;

  const targetHost = parsed.host.toLowerCase();
  if (targetHost === ctx.host.toLowerCase()) return parsed.origin;

  const allowList = String(systemConfig?.allowedSsoOrigins ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (allowList.includes(targetHost) || allowList.includes(parsed.origin.toLowerCase())) {
    return parsed.origin;
  }

  logger.warn(`[SSO] 拒绝不受信任的回跳源: ${raw}（已回落到 ${selfOrigin}）`);
  return selfOrigin;
}

router.get(
  "/sso",
  permission({ token: false, level: null }),
  validator({
    query: { username: String, token: String, instanceId: String, daemonId: String, origin: String }
  }),
  async (ctx: Koa.ParameterizedContext) => {
    const userName = parseUserName(String(ctx.request.query.username));
    const token = String(ctx.request.query.token);
    // 先校验 token，再决定是否建立会话；回跳地址走白名单校验
    if (UserSSOService.verifySSOToken(userName, token)) {
      const redirect = `${resolveSafeOrigin(ctx)}/#/instances/terminal?daemonId=${encodeURIComponent(
        String(ctx.request.query.daemonId)
      )}&instanceId=${encodeURIComponent(String(ctx.request.query.instanceId))}&from=sso`;
      logger.warn("SSO login: username: %s, redirect: %s", userName, redirect);
      loginSuccess(ctx, userName);
      return ctx.redirect(redirect);
    } else {
      throw new Error($t("TXT_CODE_13411df7"));
    }
  }
);

router.post(
  "/request_buy_instance",
  permission({ token: false, level: null }),
  validator({
    body: {
      productId: Number,
      daemonId: String,
      code: String
    }
  }),
  async (ctx) => {
    const panelId = systemConfig?.panelId || "";
    const registerCode = systemConfig?.registerCode || "";
    const productId = toNumber(ctx.request.body.productId) ?? 0;
    const daemonId = toText(ctx.request.body.daemonId) ?? "";
    const code = toText(ctx.request.body.code) ?? "";

    // Optional
    const instanceId = toText(ctx.request.body.instanceId) ?? "";
    const username = toText(ctx.request.body.username) ?? "";

    const response = await execWithMutexId(`buy-${code}`, async () => {
      // First, check if the redeem code is valid
      const productInfo = await requestUseRedeem(
        panelId,
        registerCode,
        productId,
        daemonId,
        code,
        false
      );

      const hours = productInfo?.hours;
      if (!hours || !productInfo?.payload) {
        throw new Error($t("TXT_CODE_45d7b982"));
      }

      const { config } = JSON.parse(productInfo.payload) as {
        config: Partial<IGlobalInstanceConfig>;
      };

      logger.info(`Router /request_buy_instance Report: Product: ${JSON.stringify(productInfo)}`);

      if (!config || !productId) {
        throw new Error($t("TXT_CODE_c92156bb"));
      }

      const params = {
        category_id: productId,
        payload: config,
        username: username,
        node_id: daemonId,
        hours: hours,
        instance_id: instanceId,
        code: code
      };

      try {
        return await buyOrRenewInstance(
          instanceId ? RequestAction.RENEW : RequestAction.BUY,
          params,
          {
            onCreateConfirm: async () => {
              // Then, delete the redeem code
              await requestUseRedeem(panelId, registerCode, productId, daemonId, code, true);
            }
          }
        );
      } catch (error) {
        logger.error($t("TXT_CODE_55b1f20e"), error);

        throw error;
      }
    });

    ctx.body = response;
  }
);
export default router;

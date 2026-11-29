import Router from "@koa/router";
import axios from "axios";
import Koa from "koa";
import { GlobalVariable } from "mcsmanager-common";
import SystemConfig from "../entity/setting";
import { ROLE } from "../entity/user";
import { $t } from "../i18n";
import permission from "../middleware/permission";
import validator from "../middleware/validator";
import { logger } from "../service/log";
import mailService from "../service/mail_service";
import { operationLogger } from "../service/operation_logger";
import { check, checkBanIp, login, logout, register } from "../service/passport_service";
import userSystem, { TwoFactorError } from "../service/user_service";
import { checkSafeUrl } from "../utils/url";
import { systemConfig } from "../setting";

const router = new Router({ prefix: "/auth" });

// [Public Permission]
// login route
router.post(
  "/login",
  permission({ token: false, level: null }),
  validator({ body: { username: String, password: String } }),
  async (ctx: Koa.ParameterizedContext) => {
    if (systemConfig?.ssoEnabled && systemConfig?.ssoOnlyMode) {
      ctx.body = new Error("Password login is disabled. Please use SSO.");
      return;
    }
    const userName = String(ctx.request.body.username);
    const passWord = String(ctx.request.body.password);
    const code = String(ctx.request.body.code);
    if (!checkBanIp(ctx)) throw new Error($t("TXT_CODE_router.login.ban"));
    if (check(ctx)) return (ctx.body = "Logined");
    try {
      ctx.body = login(ctx, userName, passWord, code);
      operationLogger.info("user_login", {
        operator_ip: ctx.ip,
        operator_name: userName,
        login_result: true
      });
    } catch (error: any) {
      if (error instanceof TwoFactorError && !code) {
        ctx.body = "NEED_2FA";
        return;
      }
      ctx.body = error;
      operationLogger.warning("user_login", {
        operator_ip: ctx.ip,
        operator_name: userName,
        login_result: false
      });
    }
  }
);

// [Public Permission]
// exit route
router.get(
  "/logout",
  permission({ token: false, level: null, speedLimit: false }),
  async (ctx: Koa.ParameterizedContext) => {
    logout(ctx);
    ctx.body = true;
  }
);

// [Public Permission]
// Display the text of the login interface
router.all(
  "/login_info",
  permission({ token: false, level: null, speedLimit: false }),
  async (ctx: Koa.ParameterizedContext) => {
    ctx.body = {
      loginInfo: systemConfig?.loginInfo,
      brandName: systemConfig?.brandName || "",
      developer: "神之翼工作室"
    };
  }
);

// [Public Permission]
// Get the state information that the panel can expose
router.all(
  "/status",
  permission({ token: false, level: null, speedLimit: false }),
  async (ctx: Koa.ParameterizedContext) => {
    let isInstall = true;
    if (userSystem.objects.size === 0) {
      isInstall = false;
    }
    ctx.body = {
      versionChange: GlobalVariable.get("versionChange", null),
      isInstall,
      language: systemConfig?.language || null,
      settings: {
        canFileManager: systemConfig?.canFileManager || false,
        allowUsePreset: systemConfig?.allowUsePreset || false,
        businessMode: systemConfig?.businessMode || false,
        businessId: systemConfig?.businessId || null,
        allowChangeCmd: systemConfig?.allowChangeCmd || false,
        panelId: systemConfig?.panelId || null,
        ssoEnabled: systemConfig?.ssoEnabled || false,
        ssoOnlyMode: systemConfig?.ssoOnlyMode || false
      } as Partial<SystemConfig>
    };
  }
);

// [Public Permission]
// Install the panel, only available when the number of user entities is 0
router.all(
  "/install",
  permission({ token: false, level: null }),
  validator({ body: { username: String, password: String } }),
  async (ctx: Koa.ParameterizedContext) => {
    const userName = String(ctx.request.body.username);
    const passWord = String(ctx.request.body.password);
    if (userSystem.objects.size === 0) {
      if (!userSystem.validatePassword(passWord))
        throw new Error($t("TXT_CODE_router.user.passwordCheck"));
      logger.info($t("TXT_CODE_router.login.init", { userName }));
      await userSystem.create({
        userName,
        passWord,
        permission: 10
      });
      operationLogger.log("user_create", {
        operator_ip: ctx.ip,
        operator_name: userName,
        target_user_name: userName
      });
      login(ctx, userName, passWord);
      return (ctx.body = true);
    }
    throw new Error($t("TXT_CODE_router.user.installed"));
  }
);

// [Public Permission]
// Check if public registration is enabled
router.get(
  "/register_status",
  permission({ token: false, level: null, speedLimit: false }),
  async (ctx: Koa.ParameterizedContext) => {
    ctx.body = {
      publicRegister: systemConfig?.publicRegister || false
    };
  }
);

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Registration and password reset are limited to QQ Mail addresses. Numbers and
// letters before the @ are both valid QQ mailbox ids (e.g. 123456@qq.com,
// 123456789@qq.com, 123456@vip.qq.com), but no other provider is accepted.
const QQ_EMAIL_PATTERN = /^[a-z0-9._-]{3,32}@(qq|vip\.qq|foxmail)\.com$/i;

function assertQqMailbox(email: string): void {
  if (!QQ_EMAIL_PATTERN.test(email)) {
    throw new Error("仅支持 QQ 邮箱注册（例如 12345678@qq.com）");
  }
}

// [Public Permission]
// Send verification code to email for registration
router.post(
  "/send_code",
  permission({ token: false, level: null }),
  validator({ body: { email: String } }),
  async (ctx: Koa.ParameterizedContext) => {
    if (!systemConfig?.publicRegister) {
      ctx.body = new Error("Public registration is disabled");
      return;
    }
    const email = String(ctx.request.body.email).trim().toLowerCase();
    if (!emailRegex.test(email)) {
      ctx.body = new Error("Invalid email address");
      return;
    }
    try {
      assertQqMailbox(email);
    } catch (err: any) {
      ctx.body = new Error(err.message);
      return;
    }
    // 发码冷却：防止被当作邮件轰炸器 / 烧 SMTP 配额
    if (mailService.isInCooldown(email)) {
      ctx.body = new Error("请稍后再试（验证码发送过于频繁）");
      return;
    }
    // 枚举收敛：不再区分"已注册/未注册"，否则这个公开接口就是现成的邮箱
    // 存在性探测器（渗透脚本正是靠它筛出真实用户再撞库）。已注册时本轮
    // 不发码，但对外响应与未注册完全一致。
    if (userSystem.getUserByUserName(email)) {
      // 已注册：同样占用冷却窗口（行为与未注册一致），但绝不发信
      mailService.markCooldown(email);
      ctx.body = { success: true, message: "Verification code sent" };
      return;
    }
    const code = mailService.generateCode();
    mailService.storeCode(email, code);
    // 发信不阻塞响应，避免"是否真的发了信（SMTP 耗时）"构成时序侧信道
    mailService
      .sendVerificationCode(email, code)
      .then((ok) => {
        if (!ok) logger.warn(`[MAIL] register code send failed: ${email}`);
      })
      .catch((err) => logger.error(`[MAIL] register code send error: ${email} ${err}`));
    ctx.body = { success: true, message: "Verification code sent" };
  }
);

// [Public Permission]
// Send verification code to registered email for password reset
router.post(
  "/password_reset/send_code",
  permission({ token: false, level: null }),
  validator({ body: { email: String } }),
  async (ctx: Koa.ParameterizedContext) => {
    const email = String(ctx.request.body.email).trim().toLowerCase();
    if (!emailRegex.test(email)) {
      ctx.body = new Error("Invalid email address");
      return;
    }
    // 冷却判断必须放在"账号是否存在"之前，并且对所有邮箱一视同仁：
    // 若只给已存在的邮箱上冷却，那么"第二次请求是否返回冷却错误"就成了
    // 账号存在性探针 —— 统一成功响应的枚举收敛会被这一步完全绕过。
    if (mailService.isInCooldown(`reset:${email}`)) {
      ctx.body = new Error("请稍后再试（验证码发送过于频繁）");
      return;
    }

    const user = userSystem.getUserByUserName(email);
    if (!user) {
      // 不存在的邮箱：同样占用冷却窗口，但绝不发码、不存可用验证码
      mailService.markCooldown(`reset:${email}`);
      ctx.body = { success: true, message: "Password reset verification code sent" };
      return;
    }

    const code = mailService.generateCode();
    mailService.storeCode(`reset:${email}`, code);
    // 发信不阻塞响应：否则"存在"分支要等 SMTP（数百毫秒到数秒），
    // "不存在"分支立刻返回，响应耗时本身就泄露了账号是否存在。
    mailService
      .sendPasswordResetCode(email, code)
      .then((ok) => {
        if (!ok) logger.warn(`[MAIL] password reset code send failed: ${email}`);
      })
      .catch((err) => logger.error(`[MAIL] password reset code send error: ${email} ${err}`));
    ctx.body = { success: true, message: "Password reset verification code sent" };
  }
);

// [Public Permission]
// Reset password with email verification code
router.post(
  "/password_reset/confirm",
  permission({ token: false, level: null }),
  validator({ body: { email: String, password: String, code: String } }),
  async (ctx: Koa.ParameterizedContext) => {
    const email = String(ctx.request.body.email).trim().toLowerCase();
    const password = String(ctx.request.body.password);
    const code = String(ctx.request.body.code).trim();

    // 验证码确认接口也必须计入 IP 失败封禁：否则它就是一条完全不受
    // 限速约束的旁路，攻击者可以在这里无限次猜验证码。
    if (!checkBanIp(ctx)) throw new Error($t("TXT_CODE_router.login.ban"));

    if (!emailRegex.test(email)) throw new Error("Invalid email address");
    if (!userSystem.validatePassword(password)) {
      throw new Error($t("TXT_CODE_router.user.passwordCheck"));
    }
    const user = userSystem.getUserByUserName(email);
    // 统一成同一句提示：不暴露"该邮箱存在但验证码错了"与"邮箱不存在"的区别
    if (!user) throw new Error("Invalid or expired verification code");
    if (!mailService.verifyCode(`reset:${email}`, code)) {
      throw new Error("Invalid or expired verification code");
    }

    await userSystem.edit(user.uuid, { passWord: password });
    logger.info(`[PASSWORD_RESET] Password reset completed: ${email}`);
    try {
      operationLogger.info("user_config_change" as any, {
        operator_ip: ctx.ip,
        operator_name: email,
        target_user_name: email
      });
    } catch (_) {}

    ctx.body = true;
  }
);

// [Public Permission]
// Public registration with email + password + verification code
router.post(
  "/register",
  permission({ token: false, level: null }),
  validator({ body: { email: String, password: String, code: String } }),
  async (ctx: Koa.ParameterizedContext) => {
    if (!systemConfig?.publicRegister) {
      ctx.body = new Error("Public registration is disabled");
      return;
    }
    const email = String(ctx.request.body.email).trim().toLowerCase();
    const password = String(ctx.request.body.password);
    const code = String(ctx.request.body.code);

    // 注册同样计入 IP 失败封禁：验证码是可以被猜的，这里也必须受限
    if (!checkBanIp(ctx)) throw new Error($t("TXT_CODE_router.login.ban"));

    // Validate email format
    if (!emailRegex.test(email)) {
      throw new Error("Invalid email address");
    }
    assertQqMailbox(email);

    // Validate password
    if (!userSystem.validatePassword(password)) {
      throw new Error($t("TXT_CODE_router.user.passwordCheck"));
    }

    // Verify code
    if (!mailService.verifyCode(email, code)) {
      throw new Error("Invalid or expired verification code");
    }

    // Check duplicate
    if (userSystem.getUserByUserName(email)) {
      throw new Error("Email already registered");
    }

    // Create user (username = email, permission = USER)
    const result = await register(ctx, email, password, ROLE.USER);
    if (!result) {
      throw new Error("Registration failed");
    }

    logger.info(`[REGISTER] New user registered: ${email}`);
    try {
      operationLogger.info("user_register" as any, {
        operator_ip: ctx.ip,
        operator_name: email
      });
    } catch (_) {}

    // Auto-login after registration
    ctx.body = login(ctx, email, password);
  }
);

router.all(
  "/proxy",
  validator({ query: { target: String } }),
  permission({ level: ROLE.ADMIN }),
  async (ctx) => {
    try {
      const target = String(ctx.query.target);
      const method = String(ctx.query.method || ctx.method || "GET").toUpperCase();

      // 这是一条"服务端代发任意请求"的接口，本质是 SSRF：即使只有管理员能用，
      // 一旦管理员账号被钓鱼/会话被劫持，攻击者就能借它打内网（Redis、
      // 云元数据 169.254.169.254、内网管理口）。这里补三道约束：
      //   1. 目标必须解析到公网（复用面板的强校验 checkSafeUrl）；
      //   2. 只允许 GET / POST，不支持任意方法穿透；
      //   3. 限制响应体大小，避免被当作放大器或拖垮内存。
      if (method !== "GET" && method !== "POST") {
        throw new Error("Only GET/POST are allowed");
      }
      if (!(await checkSafeUrl(target))) {
        throw new Error("不允许代理该地址（仅支持公网 http/https 链接）");
      }

      const response = await axios.request({
        method,
        url: target,
        maxContentLength: 5 * 1024 * 1024,
        maxBodyLength: 5 * 1024 * 1024,
        timeout: 15000
      });
      if (response.status !== 200) throw new Error("Response code != 200");
      ctx.body = response.data;
    } catch (err) {
      ctx.body = err;
    }
  }
);

export default router;

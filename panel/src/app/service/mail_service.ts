import { timingSafeEqual } from "node:crypto";
import { systemConfig } from "../setting";
import { logger } from "./log";

// Simple in-memory verification code store with expiry
interface CodeEntry {
  code: string;
  expiresAt: number;
  // 已尝试校验的次数。超过上限即作废，防止 6 位验证码被暴力枚举。
  attempts: number;
  // 最近一次发送时间，用于发码冷却
  sentAt: number;
}

/** 单个验证码允许的最大错误次数，超过即作废、必须重新发码 */
const MAX_CODE_ATTEMPTS = 5;
/** 同一邮箱两次发码之间的最小间隔 */
const CODE_RESEND_COOLDOWN_MS = 60 * 1000;

class MailService {
  private codeStore: Map<string, CodeEntry> = new Map();

  // Clean expired codes periodically
  private cleanupTimer: NodeJS.Timeout | null = null;

  startCleanup() {
    // Clean expired codes every 60 seconds
    this.cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [email, entry] of this.codeStore) {
        if (now > entry.expiresAt) {
          this.codeStore.delete(email);
        }
      }
    }, 60000);
  }

  stopCleanup() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  // Generate a 6-digit verification code
  generateCode(): string {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  // Store a verification code for an email (valid for 5 minutes)
  storeCode(email: string, code: string): void {
    this.codeStore.set(email, {
      code,
      expiresAt: Date.now() + 5 * 60 * 1000, // 5 minutes
      attempts: 0,
      sentAt: Date.now()
    });
  }

  /**
   * 只占用冷却窗口、不发码。
   *
   * 用途：让"邮箱不存在"和"邮箱存在"两条分支在**发送冷却**上表现完全一致。
   * 否则会出现这样一个存在性探针：不存在的邮箱怎么发都返回成功，而存在的邮箱
   * 第二次发码会返回"发送过于频繁" —— 攻击者只要连发两次就能确认账号是否存在
   * （统一成功响应的做法会被这一步完全绕过）。渗透工具正是踩到冷却才停下的。
   */
  markCooldown(email: string): void {
    this.codeStore.set(email, {
      // 空码 + 已过期：既占住 sentAt 冷却，又不可能被 verifyCode 命中
      code: "",
      expiresAt: 0,
      attempts: 0,
      sentAt: Date.now()
    });
  }

  /**
   * 是否处于发码冷却期。
   * 没有冷却的话，攻击者可以无限触发发信 —— 既是邮件轰炸，也会烧掉
   * 自建 SMTP 的发送配额（对方渗透脚本里就有"自动重发码"这一步）。
   */
  isInCooldown(email: string, cooldownMs: number = CODE_RESEND_COOLDOWN_MS): boolean {
    const entry = this.codeStore.get(email);
    if (!entry) return false;
    return Date.now() - entry.sentAt < cooldownMs;
  }

  /**
   * Verify a code for an email.
   *
   * 安全要点（旧实现两个漏洞）：
   *   1. 旧版猜错既不计次也不作废 —— 6 位验证码在 5 分钟有效期内可以无限次
   *      枚举，配合公开的 /password_reset/confirm 就等于能直接改掉别人密码。
   *      现在每个码最多允许 MAX_CODE_ATTEMPTS 次错误，超限立即作废。
   *   2. 旧版用 !== 逐字符比较，存在时序侧信道；改为定长常量时间比较。
   */
  verifyCode(email: string, code: string): boolean {
    const entry = this.codeStore.get(email);
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) {
      this.codeStore.delete(email);
      return false;
    }

    if (!this.safeEqual(entry.code, code)) {
      entry.attempts += 1;
      if (entry.attempts >= MAX_CODE_ATTEMPTS) {
        // 错误次数用尽：作废，要求重新发码
        this.codeStore.delete(email);
        logger.warn(
          `[MAIL] verification code for ${email} invalidated after ${entry.attempts} failed attempts`
        );
      }
      return false;
    }

    // Code used, delete it (one-time use)
    this.codeStore.delete(email);
    return true;
  }

  /** 定长、常量时间比较，避免按字符提前返回泄露前缀信息 */
  private safeEqual(expected: string, actual: string): boolean {
    const a = Buffer.from(String(expected ?? ""), "utf8");
    const b = Buffer.from(String(actual ?? ""), "utf8");
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  // Delete code for an email
  deleteCode(email: string): void {
    this.codeStore.delete(email);
  }

  async sendCodeEmail(
    toEmail: string,
    code: string,
    scene: "register" | "reset" = "register"
  ): Promise<boolean> {
    const cfg = systemConfig;
    if (!cfg?.smtpEnabled) {
      logger.warn("[Mail] SMTP not enabled, cannot send verification code");
      return false;
    }

    const { smtpHost, smtpPort, smtpUser, smtpPass, smtpFrom, smtpSecure } = cfg;
    if (!smtpHost || !smtpUser || !smtpPass) {
      logger.warn("[Mail] SMTP config incomplete");
      return false;
    }

    const isReset = scene === "reset";
    const title = isReset ? "重置密码验证码" : "注册验证码";
    const actionText = isReset ? "重置密码" : "注册";

    try {
      const nodemailer = require("nodemailer");
      const port = smtpPort || 587;
      const isSecure = smtpSecure ?? (port === 465);

      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port,
        secure: isSecure,
        requireTLS: !isSecure,
        auth: {
          user: smtpUser,
          pass: smtpPass
        },
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 15000
      });

      const from = smtpFrom || smtpUser;
      const info = await transporter.sendMail({
        from,
        to: toEmail,
        subject: `[SY MCSManager] ${title}: ${code}`,
        text: `您在 SY MCSManager 面板的${actionText}验证码是: ${code}\n\n验证码 5 分钟内有效。\n\n如非本人操作，请忽略此邮件。`,
        html: `<div style="font-family: 'Microsoft YaHei', Arial, sans-serif; padding: 24px; max-width: 480px;">
          <h2 style="color: #C59724; margin-bottom: 8px;">SY MCSManager</h2>
          <p style="color: #555;">您的${title}：</p>
          <div style="font-size: 36px; font-weight: bold; letter-spacing: 10px; padding: 24px; background: #FCFAF5; text-align: center; border-radius: 10px; border: 1px solid #E8E0D0; margin: 16px 0; color: #292524;">
            ${code}
          </div>
          <p style="color: #999; font-size: 13px;">验证码 5 分钟内有效，请勿泄露。</p>
          <p style="color: #bbb; font-size: 12px;">如非本人操作，请忽略此邮件。</p>
        </div>`
      });

      logger.info(`[Mail] ${title} sent to ${toEmail}, messageId: ${info.messageId}`);
      return true;
    } catch (err: any) {
      logger.error(`[Mail] Failed to send email: ${err.message}`);
      logger.info(`[Mail] === ${title} for ${toEmail}: ${code} ===`);
      return false;
    }
  }

  // Send verification email via SMTP
  async sendVerificationCode(toEmail: string, code: string): Promise<boolean> {
    return this.sendCodeEmail(toEmail, code, "register");
  }

  async sendPasswordResetCode(toEmail: string, code: string): Promise<boolean> {
    return this.sendCodeEmail(toEmail, code, "reset");
  }
}

export default new MailService();

// 登录失败计数与封禁的纯逻辑模块（无外部依赖，便于单元测试）。
//
// 旧实现有几个问题：
//   1. 计数永不过期 —— 长期偶尔失败一次的合法 IP 最终也会被封；
//   2. 被封后写入哨兵值 999，丢失真实计数；
//   3. 封禁清理的 setTimeout 是"闭包式"的，一条过期的定时器
//      会把同一 IP 更新的封禁记录一并删掉（陈旧定时器问题）。
//
// 新实现改为「有界滑动窗口」：只有在 LOGIN_FAILED_WINDOW_MS 内连续失败才累计，
// 超过窗口则计数清零；封禁记录带上 bannedAt 时间戳，过期自然失效。

export interface IpFailureRecord {
  // 当前窗口内累计的失败次数
  count: number;
  // 最近一次失败的时间戳（毫秒），用于窗口过期判断
  updatedAt: number;
  // 被封禁的时间戳（毫秒），未封禁时不存在
  bannedAt?: number;
}

export type FailureDecision = "allow" | "deny";

export interface RegisterFailureOptions {
  // 系统配置里的 loginCheckIp。为 false 时仍然计数（保留统计/兼容），但不拦截
  loginCheckIp: boolean;
  now?: number;
  maxFailures?: number;
  windowMs?: number;
  banDurationMs?: number;
}

export interface FailureResult {
  decision: FailureDecision;
  // 仅在"本次请求刚刚触发封禁"时为 true，
  // 调用方据此只安排一次清理定时器，而不是每个被拒请求都安排
  newlyBanned: boolean;
}

// 超过这个时长的失败计数视为作废
export const LOGIN_FAILED_WINDOW_MS = 10 * 60 * 1000;
// 窗口内失败次数超过此值即触发封禁
export const LOGIN_FAILED_MAX = 10;
// 封禁持续时间
export const IP_BAN_DURATION_MS = 10 * 60 * 1000;

/**
 * 返回某条记录当前仍然有效的失败次数；
 * 记录不存在或窗口已过期时返回 0。
 */
export function getActiveFailureCount(
  record: IpFailureRecord | undefined,
  now: number,
  windowMs: number = LOGIN_FAILED_WINDOW_MS
): number {
  if (!record) return 0;
  if (now - record.updatedAt >= windowMs) return 0;
  return record.count;
}

/** 记录是否仍在封禁期内 */
export function isBanned(
  record: IpFailureRecord | undefined,
  now: number,
  banDurationMs: number = IP_BAN_DURATION_MS
): boolean {
  if (!record || record.bannedAt === undefined) return false;
  return now - record.bannedAt < banDurationMs;
}

/** 清除某 IP 的失败记录。每次登录成功都调用，保证密码与 SSO 路径行为一致 */
export function resetFailure(ipMap: Record<string, IpFailureRecord>, ip: string): void {
  delete ipMap[ip];
}

/**
 * 登记一次登录尝试，返回是否放行。
 *
 * 注意：旧版是在"每次请求"都 +1，包括被拒绝的请求，
 * 导致攻击者被封后计数继续膨胀。新逻辑在封禁期内不再累加。
 */
export function registerFailureAttempt(
  ipMap: Record<string, IpFailureRecord>,
  ip: string,
  options: RegisterFailureOptions
): FailureResult {
  const {
    loginCheckIp,
    now = Date.now(),
    maxFailures = LOGIN_FAILED_MAX,
    windowMs = LOGIN_FAILED_WINDOW_MS,
    banDurationMs = IP_BAN_DURATION_MS
  } = options;

  // 已在封禁期内：直接拒绝，不再累加计数
  if (loginCheckIp && isBanned(ipMap[ip], now, banDurationMs)) {
    return { decision: "deny", newlyBanned: false };
  }

  const activeCount = getActiveFailureCount(ipMap[ip], now, windowMs);

  // 窗口内失败超限：登记封禁时间
  if (loginCheckIp && activeCount > maxFailures) {
    ipMap[ip] = { count: activeCount, updatedAt: now, bannedAt: now };
    return { decision: "deny", newlyBanned: true };
  }

  ipMap[ip] = { count: activeCount + 1, updatedAt: now };
  return { decision: "allow", newlyBanned: false };
}

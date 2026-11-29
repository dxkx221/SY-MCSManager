import { promises as dns } from "node:dns";
import { isIP } from "node:net";

/**
 * 判断某个已解析出的 IP 是否属于内网 / 保留 / 环回地址。
 *
 * 之所以必须基于**解析结果**判断：只靠正则拦截字面量 IP 是无效的 ——
 * 攻击者可以让自己的域名解析到 127.0.0.1 或 169.254.169.254（云元数据），
 * 字面量检查完全看不到。旧实现正是只做字符串匹配，属于可绕过的 SSRF 防护。
 */
function isPrivateAddress(address: string, family: number): boolean {
  if (family === 6) {
    const n = address.toLowerCase();
    return (
      n === "::" ||
      n === "::1" ||
      n.startsWith("fc") ||
      n.startsWith("fd") ||
      /^fe[89ab]/.test(n) ||
      n.startsWith("::ffff:")
    );
  }

  const parts = address.split(".").map(Number);
  const [first, second] = parts;
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) || // CGNAT
    (first === 169 && second === 254) || // link-local / 云元数据
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 192 && second === 0) || // 192.0.0.0/24 保留
    (first === 198 && (second === 18 || second === 19)) || // 基准测试网段
    first >= 224 // 组播 / 保留
  );
}

/**
 * 校验外部 URL 是否安全（防 SSRF）。
 *
 * 与旧实现的区别：
 *   1. 真正解析 DNS，并拒绝任何落点在内网/环回/链路的地址；
 *   2. 只允许 http / https；
 *   3. 是 async 的 —— 调用方必须 await。旧版是同步返回，无法做 DNS 校验。
 *
 * 残余风险：DNS rebinding（校验与真正连接之间记录被改）仍有一定窗口，
 * 但已需要攻击者控制权威 DNS 且精确命中时间窗，风险大幅下降。
 */
export async function checkSafeUrl(url: string): Promise<boolean> {
  try {
    const urlObj = new URL(url);
    const hostname = urlObj.hostname.toLowerCase();

    if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") return false;

    // 字面量 IP（含 IPv6 方括号形式）一律拒绝：正常下载源都是域名
    if ((hostname.startsWith("[") && hostname.endsWith("]")) || isIP(hostname) !== 0) {
      return false;
    }

    if (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal")
    ) {
      return false;
    }

    const parts = hostname.split(".");
    if (parts.length < 2 || parts.some((p) => p.length === 0)) return false;

    const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
    if (addresses.length === 0) return false;
    if (addresses.some(({ address, family }) => isPrivateAddress(address, family))) {
      return false;
    }

    return true;
  } catch (error) {
    return false;
  }
}

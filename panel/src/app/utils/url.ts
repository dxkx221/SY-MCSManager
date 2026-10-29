import { promises as dns } from "dns";
import { isIP } from "net";

/**
 * 判断一个解析出来的 IP 是否属于内网/保留地址段。
 *
 * 这是 SSRF 防护的核心：仅靠正则拦截字面量 IP 是不安全的，
 * 攻击者可以用 DNS 重绑定（一个域名先解析到公网，再解析到 127.0.0.1）
 * 或直接用短域名绕过。必须实际解析 DNS 再判断。
 */
function isPrivateAddress(address: string, family: number): boolean {
  if (family === 6) {
    const normalized = address.toLowerCase();
    return (
      normalized === "::" ||
      normalized === "::1" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      /^fe[89ab]/.test(normalized) ||
      normalized.startsWith("::ffff:")
    );
  }

  const [first, second] = address.split(".").map(Number);
  return (
    first === 0 ||
    first === 10 ||
    (first === 100 && second >= 64 && second <= 127) ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

/**
 * 校验一个外部 URL 是否安全（防 SSRF）。
 *
 * 注意：本函数是 async 的，因为需要真实解析 DNS。
 * 调用方必须 `await`，否则永远拿到 Promise 对象（恒为真）。
 */
export async function checkSafeUrl(url: string): Promise<boolean> {
  try {
    const urlObj = new URL(url);
    const hostname = urlObj.hostname.toLowerCase();

    // 拒绝字面量 IP（含 IPv6 方括号形式）
    if ((hostname.startsWith("[") && hostname.endsWith("]")) || isIP(hostname) !== 0) {
      return false;
    }

    // 拒绝本地域名
    if (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local")
    ) {
      return false;
    }

    // 必须包含至少一个点，排除单个词的主机名
    if (!hostname.includes(".")) {
      return false;
    }

    // 顶级域不能为空
    const parts = hostname.split(".");
    if (parts.length < 2 || parts.some((part) => part.length === 0)) {
      return false;
    }

    // 只允许 http / https
    if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
      return false;
    }

    // 真实解析 DNS，任一结果落在内网段即拒绝
    const addresses = await dns.lookup(hostname, {
      all: true,
      verbatim: true
    });

    if (
      addresses.length === 0 ||
      addresses.some(({ address, family }) => isPrivateAddress(address, family))
    ) {
      return false;
    }

    return true;
  } catch (error) {
    return false;
  }
}

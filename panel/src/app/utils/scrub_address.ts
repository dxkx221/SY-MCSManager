const HIDDEN_ADDRESS = "[地址已隐藏]";

/**
 * 隐去文本中的后端定址。
 *
 * 背景：面板会把 daemon（远程节点）抛出的原始错误直接回给前端，而
 * Node 的 `connect ECONNREFUSED 10.0.0.5:24444`、socket.io 的
 * `xhr poll error` 等消息自带 IP:端口。任何人只要触发一次连接失败，
 * 就能从报错弹窗里读到节点地址，进而绕过前置反向代理直连后端 ——
 * 而限流、可疑名单、断回源这些防护全部部署在反代层，直连等于全部失效。
 *
 * 因此在响应出口统一打码，覆盖所有客户端（多个前端、卡网、第三方对接），
 * 不必依赖每个前端各自的错误展示逻辑。
 *
 * 顺序很重要：先处理带协议的完整 URL，再处理裸 IP，最后处理主机名，
 * 否则 URL 被拆碎后会残留协议片段。
 */
export function scrubBackendAddress(input: unknown): string {
  let text = String(input ?? "");
  if (!text) return text;

  // 1) ECONNREFUSED 1.2.3.4:24444 —— 保留错误码，只隐去地址
  text = text.replace(
    /\b(ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN)\s+(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?/gi,
    "$1 " + HIDDEN_ADDRESS
  );

  // 2) 完整 URL：保留协议，隐去主机与端口
  text = text.replace(/\b(https?|wss?|ftp):\/\/[^\s"'`)\]}，。]+/gi, "$1://" + HIDDEN_ADDRESS);

  // 3) 裸 IPv4（可带端口）。要求四段，避免误伤 1.11.23 这类版本号
  text = text.replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g, HIDDEN_ADDRESS);

  // 4) 主机名:端口，例如 daemon.internal:24444
  text = text.replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d{1,5})\b/gi, HIDDEN_ADDRESS);

  // 5) 方括号 IPv6，可带端口
  text = text.replace(/\[[0-9a-f:.]+\](?::\d{1,5})?/gi, HIDDEN_ADDRESS);

  return text;
}

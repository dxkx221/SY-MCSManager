export function checkSafeName(name: string) {
  if (name === undefined || name === null || name.length === 0) return false;
  name = String(name).trim();
  if (name.length === 0) return false;
  return /^[A-Za-z0-9-_]+$/.test(name);
}

/**
 * 校验文件名是否安全。
 *
 * 用于所有由客户端提供、会被拼进文件路径的设置项（如 SSL 证书文件名）。
 * 拦截路径分隔符和命令/通配符注入字符，防止目录穿越。
 */
export function checkFileName(fileName?: string): boolean {
  if (!fileName) return false;
  const blackKeys = ["/", "\\", "|", "?", "*", ">", "<", ";", '"'];
  for (const ch of blackKeys) {
    if (fileName.includes(ch)) return false;
  }
  return true;
}

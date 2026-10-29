import { removeTrail } from "./string";

/**
 * 取当前前端"对外可访问的主机名"。
 *
 * 原实现直接用 window.location.hostname，隐含假设「前端与 Daemon 在同一台机器」。
 * 多前端架构下这个假设不成立：用户访问的是前端节点 fe1/fe2，
 * 而 Daemon 可能在完全另一台机器上，直接用 hostname 会拼出错误地址。
 *
 * 因此支持在 index.html 里预先注入一个覆盖值：
 *   <script>window.__MCSM_DAEMON_HOST__ = "mmc.mcszy.cn";</script>
 * 未注入时保持原有行为，不破坏单机部署。
 */
function currentFrontendHost(): string {
  const injected = (window as any).__MCSM_DAEMON_HOST__;
  if (typeof injected === "string" && injected.trim().length > 0) {
    return injected.trim();
  }
  return window.location.hostname;
}

export function parseIp(ip: string) {
  if (ip.toLowerCase() === "localhost" || ip === "127.0.0.1") {
    return currentFrontendHost();
  }
  return ip;
}

export type RemoteMappingEntry = {
  from: {
    addr: string;
    prefix: string;
  };
  to: {
    addr: string;
    prefix: string;
  };
};

export function mapDaemonAddress(remoteMappings: RemoteMappingEntry[]) {
  const loc = window.location;
  let addr = loc.host;
  if (loc.port === "") {
    if (loc.protocol === "http:") addr = `${addr}:80`;
    if (loc.protocol === "https:") addr = `${addr}:443`;
  }
  const match = remoteMappings.find(
    (entry) =>
      entry.from.addr === addr &&
      removeTrail(entry.from.prefix, "/") === removeTrail(loc.pathname, "/")
  );
  if (!match) return undefined;
  return match.to;
}

export function parseForwardAddress(addr: string, require: "http" | "ws") {
  // save its protocol header
  //ws://127.0.0.1:25565
  let protocol = `${window.location.protocol}//`;
  const addrProtocolString = addr.toLocaleLowerCase();
  if (require === "http") {
    if (addrProtocolString.indexOf("ws://") === 0) protocol = "http://";
    else if (addrProtocolString.indexOf("wss://") === 0) protocol = "https://";
    else if (addrProtocolString.indexOf("http://") === 0) protocol = "http://";
    else if (addrProtocolString.indexOf("https://") === 0) protocol = "https://";
    else if (protocol === "https://") protocol = "https://";
    else protocol = "http://";
  }
  if (require === "ws") {
    if (addrProtocolString.indexOf("http://") === 0) protocol = "ws://";
    else if (addrProtocolString.indexOf("https://") === 0) protocol = "wss://";
    else if (addrProtocolString.indexOf("ws://") === 0) protocol = "ws://";
    else if (addrProtocolString.indexOf("wss://") === 0) protocol = "wss://";
    else if (protocol === "https://") protocol = "wss://";
    else protocol = "ws://";
  }

  // remove potentially redundant headers
  addr = deleteWebsocketHeader(deleteHttpHeader(addr));

  // port and ip are separated
  let daemonPort = null;
  let onlyAddr = null;
  if (addr.split(":").length === 2) {
    onlyAddr = addr.split(":")[0];
    daemonPort = parseInt(addr.split(":")[1].split("/")[0]);
    if (isNaN(daemonPort))
      throw new Error(`The address ${addr} failed to resolve, the port is incorrect`);
  } else {
    onlyAddr = addr;
  }

  let path = null;
  if (addr.indexOf("/") != -1) {
    path = addr.slice(addr.indexOf("/"));
  }

  // Reassemble the address based on the separated port and ip
  const checkAddr = onlyAddr.toLocaleLowerCase();
  if (checkAddr.indexOf("localhost") === 0 || checkAddr.indexOf("127.0.0.") === 0) {
    addr = `${protocol}${currentFrontendHost()}${daemonPort ? `:${daemonPort}` : ""}${
      path ?? ""
    }`;
  } else {
    addr = `${protocol}${onlyAddr}${daemonPort ? `:${daemonPort}` : ""}${path ?? ""}`;
  }
  return addr;
}

// The ws address on the Daemon side is converted into an http address
export function daemonWsAddressToHttp(wsAddr = "") {
  if (wsAddr.toLocaleLowerCase().indexOf("ws://") === 0) {
    return `http://${wsAddr.slice(5)}`;
  } else if (wsAddr.toLocaleLowerCase().indexOf("wss://") === 0) {
    return `https://${wsAddr.slice(6)}`;
  }
  return wsAddr;
}

export function deleteWebsocketHeader(wsAddr: string) {
  if (wsAddr.toLocaleLowerCase().indexOf("ws://") === 0) {
    return `${wsAddr.slice(5)}`;
  } else if (wsAddr.toLocaleLowerCase().indexOf("wss://") === 0) {
    return `${wsAddr.slice(6)}`;
  }
  return wsAddr;
}

export function deleteHttpHeader(addr: string) {
  if (addr.toLocaleLowerCase().indexOf("http://") === 0) {
    return `${addr.slice(7)}`;
  } else if (addr.toLocaleLowerCase().indexOf("https://") === 0) {
    return `${addr.slice(8)}`;
  }
  return addr;
}

// The ws address on the Daemon side is converted to the local ws address
export function daemonWsAddressToWs(wsAddr = "") {
  if (
    wsAddr.toLocaleLowerCase().indexOf("ws://") !== 0 &&
    wsAddr.toLocaleLowerCase().indexOf("wss://") !== 0
  ) {
    return `ws://${wsAddr}`;
  }
  return wsAddr;
}

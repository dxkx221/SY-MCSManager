import { v4 } from "uuid";
import { IPacket, IRequestPacket } from "../entity/entity_interface";
import RemoteService from "../entity/remote_service";
import { $t } from "../i18n";

class RemoteError extends Error {
  constructor(msg: string) {
    super(msg);
  }
}

export class RemoteRequestTimeoutError extends RemoteError {
  constructor(msg: string) {
    super(msg);
  }
}

// Use RemoteRequest to send Socket.io events and data to remote services,
// and support synchronous response data (such as HTTP).
export default class RemoteRequest {
  constructor(public readonly rService?: RemoteService) {
    if (!this.rService || !this.rService.socket) throw new Error($t("TXT_CODE_ca8072bd"));
  }

  /**
   * 安全：对外可见的节点标识。
   *
   * 报错信息会原样返回到浏览器弹窗，若拼接 config.ip 就等于向
   * 所有能触发该错误的用户公开节点地址。这里统一改成节点备注名
   * 或 UUID 短码 —— 足以让运维定位节点，但不泄露任何网络地址。
   */
  private nodeLabel(): string {
    if (!this.rService) return "unknown";
    return this.rService.config.remarks || this.rService.uuid.slice(0, 8);
  }

  // request to remote daemon
  public async request<T = any>(
    event: string,
    data?: any,
    timeout = 6000,
    force = false
  ): Promise<T> {
    if (!this.rService || !this.rService.socket) throw new Error($t("TXT_CODE_3d94ea16"));
    if (!this.rService.available && !force)
      throw new Error($t("TXT_CODE_b7d38e78") + ` Node: ${this.nodeLabel()}`);
    if (!this.rService.socket.connected && !force)
      throw new Error($t("TXT_CODE_7c650d80") + ` Node: ${this.nodeLabel()}`);

    return new Promise((resolve, reject) => {
      let countdownTask: NodeJS.Timeout;
      const uuid = [v4(), new Date().getTime()].join("");
      const protocolData: IRequestPacket = { uuid, data };

      const fn = (msg: IPacket) => {
        if (msg.uuid === uuid) {
          if (countdownTask) clearTimeout(countdownTask);
          this.rService?.socket?.removeListener(event, fn);
          if (msg.status == RemoteService.STATUS_OK) resolve(msg.data);
          else if (msg.data.err) {
            reject(new RemoteError(msg.data.err));
          } else {
            reject(new RemoteError(msg.data));
          }
        }
      };

      if (timeout) {
        countdownTask = setTimeout(() => {
          this.rService?.socket?.removeListener(event, fn);
          reject(
            new RemoteRequestTimeoutError(
              [$t("TXT_CODE_bd99b64e"), this.nodeLabel()].join(" ")
            )
          );
        }, timeout);
      }

      this.rService?.socket?.on(event, fn);
      // send command
      this.rService?.emit(event, protocolData);
    });
  }
}

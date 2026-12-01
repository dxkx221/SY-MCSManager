import axios from "axios";
import fs from "fs-extra";
import { t } from "i18next";
import { toText } from "mcsmanager-common";
import path from "path";
import { MARKET_CACHE_FILE_PATH, PERSISTENT_UPLOAD_DIR_PATH, SAVE_DIR_PATH } from "../const";
import RemoteRequest from "../service/remote_command";
import RemoteServiceSubsystem from "../service/remote_service";
import userSystem from "../service/user_service";
import { systemConfig } from "../setting";
import collaborationService from "./collaboration_service";
import { hideLegacyManagedEnv } from "./docker_proxy_legacy";

export enum INSTANCE_STATUS {
  BUSY = -1,
  STOP = 0,
  STOPPING = 1,
  STARTING = 2,
  RUNNING = 3
}
export const INSTANCE_STATUS_TEXT: Record<number, string> = {
  [INSTANCE_STATUS.BUSY]: t("TXT_CODE_342a04a9"),
  [INSTANCE_STATUS.STOP]: t("TXT_CODE_15f2e564"),
  [INSTANCE_STATUS.STOPPING]: t("TXT_CODE_a409b8a9"),
  [INSTANCE_STATUS.STARTING]: t("TXT_CODE_175b570d"),
  [INSTANCE_STATUS.RUNNING]: t("TXT_CODE_bdb620b9")
};

export interface IAdvancedInstanceInfo {
  instanceUuid: string;
  daemonId: string;
  hostIp?: string;
  remarks?: string;
  status?: number;
  nickname?: string;
  ie?: string;
  oe?: string;
  endTime?: number;
  lastDatetime?: number;
  stopCommand?: string;
  type?: string;
  processType?: string;
  docker?: Record<string, any>;
  info?: Record<string, any>;
  collaborationRole?: string;
  collaborationPermissions?: string[];
  collaborationOwnerUuid?: string;
  collaborationOwnerName?: string;
  collaborationExpiresAt?: number;
}

// Multi-forward operation method
export function multiOperationForwarding(
  instances: any[],
  callback: (daemonId: string, instanceUuids: string[]) => void
) {
  // classification table
  const map = new Map<string, string[]>();
  // Classify remote hosts and instance IDs based on information
  for (const instanceInfo of instances) {
    const daemonId: string = instanceInfo.daemonId;
    const instanceUuid: string = instanceInfo.instanceUuid;
    if (map.has(daemonId)) {
      map.get(daemonId)?.push(instanceUuid);
    } else {
      map.set(daemonId, [instanceUuid]);
    }
  }
  // Pack and forward the classified data separately
  for (const iterator of map) {
    const daemonId = iterator[0];
    const instanceUuids = iterator[1];
    callback(daemonId, instanceUuids);
  }
}

export async function getInstancesByUuid(
  uuid: string,
  targetDaemonId?: string,
  advanced: boolean = false
) {
  const user = userSystem.getInstance(uuid);
  if (!user) throw new Error("The UID does not exist");

  // Advanced functions are optional, analyze each instance data
  let resInstances: IAdvancedInstanceInfo[] = [];
  if (advanced) {
    const instances = [
      ...user.instances,
      ...Array.from(collaborationService.members.values())
        .filter((item) => item.memberUuid === uuid && item.active && (!item.expiresAt || item.expiresAt > Date.now()))
        .map((item) => ({
          instanceUuid: item.instanceUuid,
          daemonId: item.daemonId,
          collaborationRole: item.role,
          collaborationPermissions: item.permissions,
          collaborationOwnerUuid: item.ownerUuid,
          collaborationOwnerName: userSystem.getInstance(item.ownerUuid)?.userName || "",
          collaborationExpiresAt: item.expiresAt
        }))
    ];
    // 按节点分组：一个节点只发一次 RPC。
    // 原实现是 for + await 串行请求，一个实例一次往返；
    // 82 个实例就是 82 次串行 RPC，前端 /api/auth/?advanced=true 会因此卡住数秒，
    // 表现就是“我的应用”卡片先空着，过很久内容突然弹出来。
    const slots: (IAdvancedInstanceInfo | undefined)[] = new Array(instances.length);
    const grouped = new Map<string, Array<{ index: number; item: any }>>();

    instances.forEach((iterator: any, index: number) => {
      if (targetDaemonId && targetDaemonId !== iterator.daemonId) return;
      const remoteService = RemoteServiceSubsystem.getInstance(iterator.daemonId);
      if (!remoteService || !remoteService.available) {
        // If the remote service doesn't exist at all, load a deleted prompt
        slots[index] = {
          hostIp: "-- Unknown --",
          instanceUuid: iterator.instanceUuid,
          daemonId: iterator.daemonId,
          status: -1,
          nickname: "-- Unknown --",
          remarks: "",
          ie: "",
          oe: "",
          endTime: 0,
          lastDatetime: 0,
          stopCommand: "",
          type: "",
          processType: "",
          docker: {},
          info: {},
          collaborationRole: iterator.collaborationRole,
          collaborationPermissions: iterator.collaborationPermissions,
          collaborationOwnerUuid: iterator.collaborationOwnerUuid,
          collaborationOwnerName: iterator.collaborationOwnerName,
          collaborationExpiresAt: iterator.collaborationExpiresAt
        } as IAdvancedInstanceInfo;
        return;
      }
      const bucket = grouped.get(remoteService.uuid);
      if (bucket) bucket.push({ index, item: iterator });
      else grouped.set(remoteService.uuid, [{ index, item: iterator }]);
    });

    await Promise.all(
      Array.from(grouped.entries()).map(async ([daemonId, entries]) => {
        const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
        if (!remoteService) return;
        try {
          const list = await new RemoteRequest(remoteService).request("instance/section", {
            instanceUuids: entries.map((entry) => entry.item.instanceUuid)
          });
          const infoMap = new Map<string, any>(
            (Array.isArray(list) ? list : []).map((item: any) => [item?.instanceUuid, item])
          );
          for (const entry of entries) {
            const iterator = entry.item;
            const instancesInfo = infoMap.get(iterator.instanceUuid);
            if (!instancesInfo || !instancesInfo.config) continue;
            const config = hideLegacyManagedEnv(daemonId, iterator.instanceUuid, instancesInfo.config);
            slots[entry.index] = {
              // 安全：不再向浏览器下发节点真实地址（ip:port）。
              // 这个字段会随 /api/auth 返回给任意登录用户，等于把全部节点拓扑公开。
              // 需要节点地址的管理员请走 /api/service/remote_services（admin 权限）。
              // 前端显示改用 remarks（节点备注名）。
              hostIp: "",
              remarks: remoteService.config.remarks,
              instanceUuid: instancesInfo.instanceUuid,
              daemonId: remoteService.uuid,
              status: instancesInfo.status,
              nickname: instancesInfo.config.nickname,
              ie: instancesInfo.config.ie,
              oe: instancesInfo.config.oe,
              endTime: instancesInfo.config.endTime,
              lastDatetime: instancesInfo.config.lastDatetime,
              stopCommand: instancesInfo.config.stopCommand,
              type: instancesInfo.config.type,
              processType: instancesInfo.config.processType,
              docker: config.docker || {},
              info: instancesInfo.info || {},
              collaborationRole: iterator.collaborationRole,
              collaborationPermissions: iterator.collaborationPermissions,
              collaborationOwnerUuid: iterator.collaborationOwnerUuid,
              collaborationOwnerName: iterator.collaborationOwnerName,
              collaborationExpiresAt: iterator.collaborationExpiresAt
            } as IAdvancedInstanceInfo;
          }
        } catch (error) {
          // 单个节点失败不影响其它节点
        }
      })
    );

    // 保持与 user.instances 一致的顺序
    resInstances = slots.filter((item): item is IAdvancedInstanceInfo => Boolean(item));
  } else {
    resInstances = [
      ...user.instances,
      ...Array.from(collaborationService.members.values())
        .filter((item) => item.memberUuid === uuid && item.active && (!item.expiresAt || item.expiresAt > Date.now()))
        .map((item) => ({
          instanceUuid: item.instanceUuid,
          daemonId: item.daemonId,
          collaborationRole: item.role,
          collaborationPermissions: item.permissions,
          collaborationOwnerUuid: item.ownerUuid,
          collaborationOwnerName: userSystem.getInstance(item.ownerUuid)?.userName || "",
          collaborationExpiresAt: item.expiresAt
        }))
    ];
  }
  // respond to user data
  return {
    uuid: user.uuid,
    userName: user.userName,
    loginTime: user.loginTime,
    registerTime: user.registerTime,
    instances: resInstances,
    permission: user.permission,
    apiKey: user.apiKey,
    isInit: user.isInit,
    open2FA: user.open2FA,
    secret: user.secret,
    token: ""
  };
}

export function checkInstanceAdvancedParams(
  config: IGlobalInstanceConfig,
  isTopPermission: boolean = false
) {
  const canChangeCmd = systemConfig?.allowChangeCmd;
  if (!isTopPermission) {
    if (!canChangeCmd) return {};
    if (config.processType !== "docker") return {};
  }

  const startCommand = toText(config.startCommand);
  const updateCommand = toText(config.updateCommand);
  const dockerEnv = Array.isArray(config.docker?.env) ? config.docker.env : null;

  return {
    startCommand,
    updateCommand,
    docker: {
      env: dockerEnv
    }
  };
}

/**
 * Get the app market list
 * @returns IQuickStartTemplate
 */
export async function getAppMarketList() {
  const presetUrl = systemConfig?.presetPackAddr;
  if (!presetUrl) throw new Error("Preset Addr is empty!");

  if (presetUrl?.startsWith(SAVE_DIR_PATH)) {
    // Custom App Market List from local file
    const filesDir = PERSISTENT_UPLOAD_DIR_PATH;
    const fileName = presetUrl?.split(SAVE_DIR_PATH)[1];
    const filePath = path.join(filesDir, fileName ?? "");
    if (fs.existsSync(filePath)) {
      return JSON.parse(await fs.readFile(filePath, "utf-8")) as IQuickStartTemplate;
    } else {
      throw new Error(`Request failed, status: 404`);
    }
  } else {
    // App Market List from remote server
    const CACHE_DURATION = 6 * 60 * 60 * 1000; // 6 hours
    try {
      const stats = await fs.stat(MARKET_CACHE_FILE_PATH);
      const now = Date.now();
      const fileAge = now - stats.mtime.getTime();

      // Use cache
      if (fileAge < CACHE_DURATION) {
        const cachedData = await fs.readFile(MARKET_CACHE_FILE_PATH, "utf-8");
        return JSON.parse(cachedData) as IQuickStartTemplate;
      }
    } catch (error) {
      // Cache file doesn't exist, continue to fetch new data
    }
    // Fetch new data from remote server
    const { data: presetConfig } = await axios<IQuickStartTemplate>({
      url: presetUrl,
      method: "GET"
    });
    return presetConfig;
  }
}

import Router from "@koa/router";
import axios from "axios";
import fs from "fs-extra";
import path from "path";
import { MARKET_CACHE_FILE_PATH, PERSISTENT_UPLOAD_DIR_PATH, SAVE_DIR_PATH } from "../const";
import { ROLE } from "../entity/user";
import { $t } from "../i18n";
import permission from "../middleware/permission";
import validator from "../middleware/validator";
import collaborationService from "../service/collaboration_service";
import {
  hideLegacyManagedEnv,
  isPanelManagedDockerProxy,
  prepareLegacyDockerProxy,
  preserveLegacyManagedEnv,
  removeLegacyProxyConfig,
  withLegacyProxyLock
} from "../service/docker_proxy_legacy";
import { multiOperationForwarding } from "../service/instance_service";
import { logger } from "../service/log";
import { operationLogger } from "../service/operation_logger";
import { getUserUuid } from "../service/passport_service";
import { timeUuid } from "../service/password";
import { hasInstancePermissionByUuid, isTopPermissionByUuid } from "../service/permission_service";
import RemoteRequest from "../service/remote_command";
import RemoteServiceSubsystem from "../service/remote_service";
import userSystem from "../service/user_service";
import { systemConfig } from "../setting";

const router = new Router({ prefix: "/instance" });

async function prepareProxyBatch(daemonId: string, instanceUuids: string[]) {
  const prepared: string[] = [];
  for (let index = 0; index < instanceUuids.length; index += 8) {
    const batch = instanceUuids.slice(index, index + 8);
    const results = await Promise.all(
      batch.map(async (uuid) => {
        try {
          await prepareLegacyDockerProxy(daemonId, uuid);
          return uuid;
        } catch {
          logger.warn("Docker proxy preparation failed for a batch instance");
          return undefined;
        }
      })
    );
    for (const uuid of results) if (uuid !== undefined) prepared.push(uuid);
  }
  return prepared;
}

/**
 * 拒绝把实例工作目录设置成磁盘根目录。
 *
 * 为什么必须拦：daemon 的文件管理器以实例 cwd 为根，而 FileManager 里
 * `isRootTopRath()` 对 topPath === "/" 会**无条件放行**所有路径校验
 * （见 daemon/service/system_file.ts）。也就是说 cwd 一旦是 "/"，
 * 该实例的文件管理接口就等价于"整台机器的任意文件读写"，配合模组/配置
 * 编辑即可直接拿到服务器控制权。
 *
 * 正常业务里没人需要把实例根目录设成 "/"，所以这里直接拒绝，属于零误伤。
 */
function assertInstanceCwdSafe(config: any) {
  if (!config || typeof config !== "object") return;
  const raw = config.cwd;
  if (raw == null) return;
  const text = String(raw).trim().replace(/\\/g, "/");
  if (!text) return;
  if (text === "/" || text === "//" || /^[a-zA-Z]:\/?$/.test(text)) {
    throw new Error("实例工作目录不能设置为磁盘根目录");
  }
}

// [Low-level Permission]
// Get the details of an instance
router.get(
  "/",
  permission({ level: ROLE.USER }),
  validator({ query: { daemonId: String, uuid: String } }),
  async (ctx) => {
    try {
      const daemonId = String(ctx.query.daemonId);
      const instanceUuid = String(ctx.query.uuid);
      if (!hasInstancePermissionByUuid(getUserUuid(ctx), daemonId, instanceUuid, "instance.view"))
        throw new Error($t("TXT_CODE_permission.forbidden"));
      const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
      const result = await new RemoteRequest(remoteService).request("instance/detail", {
        instanceUuid
      });
      if (result?.config) result.config = hideLegacyManagedEnv(daemonId, instanceUuid, result.config);
      const member = collaborationService.getInstanceMember(getUserUuid(ctx), daemonId, instanceUuid);
      if (member) {
        result.collaborationRole = member.role;
        result.collaborationPermissions = member.permissions;
        result.collaborationOwnerUuid = member.ownerUuid;
        result.collaborationExpiresAt = member.expiresAt;
      }
      ctx.body = result;
    } catch (err) {
      ctx.body = err;
    }
  }
);

// [Top-level Permission]
// create instance
router.post(
  "/",
  permission({ level: ROLE.ADMIN }),
  validator({ query: { daemonId: String } }),

  async (ctx) => {
    try {
      const daemonId = String(ctx.query.daemonId);
      const config = ctx.request.body;
      assertInstanceCwdSafe(config);
      const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
      const result = await new RemoteRequest(remoteService).request("instance/new", config);
      ctx.body = result;
      operationLogger.log("instance_create", {
        daemon_id: daemonId,
        instance_id: result.instanceUuid,
        operator_ip: ctx.ip,
        operator_name: ctx.session?.["userName"],
        instance_name: result.nickname
      });
    } catch (err) {
      ctx.body = err;
    }
  }
);

// [Top-level Permission]
// upload the file when creating the instance
router.post(
  "/upload",
  permission({ level: ROLE.ADMIN }),
  validator({ query: { daemonId: String, upload_dir: String } }),
  async (ctx) => {
    try {
      const daemonId = String(ctx.query.daemonId);
      // const uploadDir = String(ctx.query.upload_dir);
      const config = ctx.request.body;
      assertInstanceCwdSafe(config);
      const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
      if (!remoteService) throw new Error($t("TXT_CODE_dd559000") + ` Daemon ID: ${daemonId}`);
      const result = await new RemoteRequest(remoteService).request("instance/new", config);
      const newInstanceUuid = result.instanceUuid;
      if (!newInstanceUuid) throw new Error($t("TXT_CODE_router.instance.createError"));
      operationLogger.log("instance_create", {
        daemon_id: daemonId,
        instance_id: newInstanceUuid,
        operator_ip: ctx.ip,
        operator_name: ctx.session?.["userName"],
        instance_name: result.nickname
      });
      // Send a cross-end file upload task to the daemon
      const addr = remoteService.config.fullAddr;
      const remoteMappings = remoteService.config.getConvertedRemoteMappings();
      const password = timeUuid();
      await new RemoteRequest(remoteService).request("passport/register", {
        name: "upload",
        password: password,
        parameter: {
          uploadDir: ".",
          instanceUuid: newInstanceUuid
        }
      });
      ctx.body = {
        instanceUuid: newInstanceUuid,
        password,
        addr,
        remoteMappings
      };
    } catch (err) {
      ctx.body = err;
    }
  }
);

// [Top-level Permission]
// Update instance information (manage users)
router.put(
  "/",
  permission({ level: ROLE.ADMIN }),
  validator({ query: { daemonId: String, uuid: String } }),
  async (ctx) => {
    try {
      const daemonId = String(ctx.query.daemonId);
      const instanceUuid = String(ctx.query.uuid);
      const config = ctx.request.body;
      assertInstanceCwdSafe(config);
      const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
      const result = await withLegacyProxyLock(daemonId, instanceUuid, async () =>
        new RemoteRequest(remoteService).request("instance/update", {
          instanceUuid,
          config: await preserveLegacyManagedEnv(daemonId, instanceUuid, config)
        })
      );
      operationLogger.log("instance_config_change", {
        daemon_id: daemonId,
        instance_id: instanceUuid,
        operator_ip: ctx.ip,
        operator_name: ctx.session?.["userName"],
        instance_name: config.nickname
      });
      ctx.body = result;
    } catch (err) {
      ctx.body = err;
    }
  }
);

// [Top-level Permission]
// delete instance
router.delete(
  "/",
  permission({ level: ROLE.ADMIN }),
  validator({ query: { daemonId: String }, body: { uuids: Object, deleteFile: Boolean } }),
  async (ctx) => {
    try {
      const daemonId = String(ctx.query.daemonId);
      const instanceUuids = ctx.request.body.uuids;
      const deleteFile = ctx.request.body.deleteFile;
      const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
      if (!instanceUuids || !Array.isArray(instanceUuids))
        throw new Error("Type error, invalid uuids or daemonId");
      const instanceIds = instanceUuids.map((uuid: string) => {
        return { instanceUuid: uuid, daemonId };
      });
      userSystem.deleteUserInstances(null, instanceIds, true);
      const result = await new RemoteRequest(remoteService).request("instance/delete", {
        instanceUuids,
        deleteFile
      });
      if (isPanelManagedDockerProxy(daemonId) && instanceUuids.length) {
        try {
          // Older Daemons may report an instance even if deletion failed.
          const remaining = await new RemoteRequest(remoteService).request<{ instanceUuid: string }[]>(
            "instance/section",
            { instanceUuids }
          );
          const remainingIds = new Set(remaining.map(({ instanceUuid }) => instanceUuid));
          await Promise.all(
            instanceUuids.filter((uuid: string) => !remainingIds.has(uuid)).map((uuid: string) =>
              removeLegacyProxyConfig(daemonId, uuid)
            )
          );
        } catch {
          logger.warn("Could not confirm cleanup of legacy Docker proxy configuration");
        }
      }
      result.instances.forEach((e: { instanceUuid: string; nickname: string }) => {
        operationLogger.log(
          "instance_delete",
          {
            daemon_id: daemonId,
            instance_id: e.instanceUuid,
            operator_ip: ctx.ip,
            operator_name: ctx.session?.["userName"],
            instance_name: e.nickname
          },
          "error"
        );
      });
      ctx.body = result;
    } catch (err) {
      ctx.body = err;
    }
  }
);

// [Top-level Permission]
// Open instance routing in batches
router.post("/multi_open", permission({ level: ROLE.ADMIN }), async (ctx) => {
  try {
    const instances = ctx.request.body;
    multiOperationForwarding(instances, async (daemonId: string, instanceUuids: string[]) => {
      const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
      prepareProxyBatch(daemonId, instanceUuids)
        .then((prepared) => {
          if (!prepared.length) return;
          return new RemoteRequest(remoteService).request("instance/open", { instanceUuids: prepared });
        })
        .then((e) => {
          e?.instances.forEach((instance: { instanceUuid: string; nickname: string }) => {
            operationLogger.log("instance_start", {
              daemon_id: daemonId,
              instance_id: instance.instanceUuid,
              operator_ip: ctx.ip,
              operator_name: ctx.session?.["userName"],
              instance_name: instance.nickname
            });
          });
        })
        .catch(() => {});
    });
    ctx.body = true;
  } catch (err) {
    ctx.body = err;
  }
});

// [Top-level Permission]
//Close instance routing in batches
router.post("/multi_stop", permission({ level: ROLE.ADMIN }), async (ctx) => {
  try {
    const instances = ctx.request.body;
    multiOperationForwarding(instances, async (daemonId: string, instanceUuids: string[]) => {
      const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
      new RemoteRequest(remoteService)
        .request("instance/stop", {
          instanceUuids
        })
        .then((e) => {
          e.instances.forEach((instance: { instanceUuid: string; nickname: string }) => {
            operationLogger.log("instance_stop", {
              daemon_id: daemonId,
              instance_id: instance.instanceUuid,
              operator_ip: ctx.ip,
              operator_name: ctx.session?.["userName"],
              instance_name: instance.nickname
            });
          });
        })
        .catch(() => {});
    });
    ctx.body = true;
  } catch (err) {
    ctx.body = err;
  }
});

// [Top-level Permission]
// batch terminate instance routing
router.post("/multi_kill", permission({ level: ROLE.ADMIN }), async (ctx) => {
  try {
    const instances = ctx.request.body;
    multiOperationForwarding(instances, async (daemonId: string, instanceUuids: string[]) => {
      const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
      new RemoteRequest(remoteService)
        .request("instance/kill", { instanceUuids })
        .then((e) => {
          e.instances.forEach((instance: { instanceUuid: string; nickname: string }) => {
            operationLogger.warning("instance_kill", {
              daemon_id: daemonId,
              instance_id: instance.instanceUuid,
              operator_ip: ctx.ip,
              operator_name: ctx.session?.["userName"],
              instance_name: instance.nickname
            });
          });
        })
        .catch((err) => {});
    });
    ctx.body = true;
  } catch (err) {
    ctx.body = err;
  }
});

// [Top-level Permission]
// restart instance routing in batches
router.post("/multi_restart", permission({ level: ROLE.ADMIN }), async (ctx) => {
  try {
    const instances = ctx.request.body;
    multiOperationForwarding(instances, async (daemonId: string, instanceUuids: string[]) => {
      const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
      prepareProxyBatch(daemonId, instanceUuids)
        .then((prepared) => {
          if (!prepared.length) return;
          return new RemoteRequest(remoteService).request("instance/restart", { instanceUuids: prepared });
        })
        .then((e) => {
          e?.instances.forEach((instance: { instanceUuid: string; nickname: string }) => {
            operationLogger.log("instance_restart", {
              daemon_id: daemonId,
              instance_id: instance.instanceUuid,
              operator_ip: ctx.ip,
              operator_name: ctx.session?.["userName"],
              instance_name: instance.nickname
            });
          });
        })
        .catch((err) => {});
    });
    ctx.body = true;
  } catch (err) {
    ctx.body = err;
  }
});

// [Top-level Permission]
// Extend instance expiration time in batches
router.post("/multi_extend_expire", permission({ level: ROLE.ADMIN }), async (ctx) => {
  try {
    const body = ctx.request.body as {
      days?: number;
      instances?: { instanceUuid: string; daemonId: string }[];
    };
    const days = Number(body?.days);
    const instances = Array.isArray(body?.instances) ? body.instances : [];
    if (!Number.isFinite(days) || days <= 0) throw new Error("请输入大于 0 的延长天数");
    if (instances.length === 0) throw new Error("请选择要操作的实例");

    const extendMs = Math.floor(days) * 24 * 3600 * 1000;
    const results: { daemonId: string; instanceUuid: string; endTime: number }[] = [];

    for (const instance of instances) {
      const daemonId = String(instance.daemonId || "");
      const instanceUuid = String(instance.instanceUuid || "");
      if (!daemonId || !instanceUuid) throw new Error("实例参数不完整");

      const remoteService = RemoteServiceSubsystem.getInstance(daemonId);
      const remoteRequest = new RemoteRequest(remoteService);
      const instanceInfo = await remoteRequest.request("instance/detail", { instanceUuid });
      const config = instanceInfo?.config || {};
      const currentEndTime = Number(config.endTime);
      const baseTime =
        currentEndTime && Number.isFinite(currentEndTime) && currentEndTime > Date.now()
          ? currentEndTime
          : Date.now();
      const endTime = baseTime + extendMs;
      await remoteRequest.request("instance/update", { instanceUuid, config: { endTime } });
      results.push({ daemonId, instanceUuid, endTime });
    }

    ctx.body = true;
  } catch (err) {
    ctx.body = err;
  }
});

// [Top-level Permission]
// Get quick install list
router.get("/quick_install_list", permission({ level: ROLE.USER }), async (ctx) => {
  if (systemConfig?.allowUsePreset === false && !isTopPermissionByUuid(getUserUuid(ctx))) {
    ctx.status = 403;
    ctx.body = new Error($t("TXT_CODE_b5a47731"));
    return;
  }

  const ADDR = systemConfig?.presetPackAddr;

  try {
    if (ADDR?.startsWith(SAVE_DIR_PATH)) {
      const filesDir = PERSISTENT_UPLOAD_DIR_PATH;
      const fileName = ADDR?.split(SAVE_DIR_PATH)[1];
      const filePath = path.join(filesDir, fileName ?? "");
      if (fs.existsSync(filePath)) {
        ctx.body = JSON.parse(await fs.readFile(filePath, "utf-8"));
      } else {
        throw new Error(`Request failed, status: 404`);
      }
      return;
    }

    // Cache logic implementation
    const CACHE_DURATION = 12 * 60 * 60 * 1000; // 12 hours

    // Check if cache file exists and is valid
    try {
      const stats = await fs.stat(MARKET_CACHE_FILE_PATH);
      const now = Date.now();
      const fileAge = now - stats.mtime.getTime();

      // Use cache
      if (fileAge < CACHE_DURATION) {
        const cachedData = await fs.readFile(MARKET_CACHE_FILE_PATH, "utf-8");
        ctx.body = JSON.parse(cachedData);
        return;
      }
    } catch (error) {
      // Cache file doesn't exist, continue to fetch new data
    }

    const res = await axios.request({
      method: "GET",
      url: ADDR
    });
    if (res.status !== 200) throw new Error(`Request failed, status: ${res.status}`);
    ctx.body = res.data;

    // Save to cache file
    fs.writeFile(MARKET_CACHE_FILE_PATH, JSON.stringify(res.data), "utf-8").catch((err: unknown) => {
      logger.warn(`Failed to write quick install cache file at ${MARKET_CACHE_FILE_PATH}: ${err}`);
    });
  } catch (err) {
    ctx.body = [];
  }
});

// [Top-level Permission]
// forward request
router.all(
  "/forward",
  permission({ level: ROLE.ADMIN }),
  validator({ query: { target: String } }),
  async (ctx) => {
    const ADDR = String(ctx.query.target);
    try {
      const response = await axios.request({
        method: ctx.request.method,
        url: ADDR,
        data: ctx.request.body
      });
      if (response.status !== 200) throw new Error("Response code != 200");
      ctx.body = response.data;
    } catch (err) {
      ctx.body = [];
    }
  }
);

export default router;

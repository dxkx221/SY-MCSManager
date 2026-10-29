import Koa from "koa";
import Router from "@koa/router";
import { ROLE, User, UserPassWordType } from "../entity/user";
import permission from "../middleware/permission";
import RemoteRequest from "../service/remote_command";
import RemoteServiceSubsystem from "../service/remote_service";
import userSystem from "../service/user_service";
import { operationLogger } from "../service/operation_logger";

const router = new Router({ prefix: "/auth" });
const FORMAT = "mcsm-account-export";
const MAX_USERS = 500;
const MAX_INSTANCES = 5000;
// Accounts register with their mailbox address, which routinely exceeds 20
// characters (e.g. 123456789@vip.qq.com, atxbk_rdrgttxhsc@aka.yeah.net).
// The limit must stay aligned with User's own userName bound, otherwise a
// perfectly valid export cannot be imported again.
const MAX_USERNAME_LENGTH = 64;

function validateArchive(value: any) {
  if (!value || value.format !== FORMAT || value.version !== 1 || !Array.isArray(value.users))
    throw new Error("不支持的账号导出文件格式");
  if (value.users.length > MAX_USERS) throw new Error(`账号数量不能超过 ${MAX_USERS}`);
  let instanceCount = 0;
  for (const user of value.users) {
    if (!user || typeof user.userName !== "string" || user.userName.trim().length < 1 || user.userName.length > MAX_USERNAME_LENGTH)
      throw new Error(`导出文件中包含无效用户名（长度需在 1-${MAX_USERNAME_LENGTH} 之间）`);
    if (![ROLE.ADMIN, ROLE.USER, ROLE.GUEST, ROLE.BAN].includes(Number(user.permission)))
      throw new Error(`账号 ${user.userName} 的权限值无效`);
    if (typeof user.passWordType !== "number" || ![UserPassWordType.bcrypt, UserPassWordType.md5].includes(user.passWordType) || typeof user.passWord !== "string")
      throw new Error(`账号 ${user.userName} 缺少有效的密码摘要`);
    const hashOk = user.passWordType === UserPassWordType.bcrypt
      ? /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(user.passWord)
      : /^[a-fA-F0-9]{32}$/.test(user.passWord);
    if (!hashOk) throw new Error(`账号 ${user.userName} 的密码摘要格式无效`);
    if (!Array.isArray(user.instances)) user.instances = [];
    instanceCount += user.instances.length;
    if (instanceCount > MAX_INSTANCES) throw new Error(`实例数量不能超过 ${MAX_INSTANCES}`);
    for (const item of user.instances) {
      if (!item || typeof item.daemonId !== "string" || typeof item.instanceUuid !== "string")
        throw new Error(`账号 ${user.userName} 中包含无效实例引用`);
    }
  }
  return value;
}

async function checkInstance(item: any) {
  const remote = RemoteServiceSubsystem.getInstance(item.daemonId);
  if (!remote || !remote.available) return { nodeAvailable: false, instanceExists: false };
  try {
    const list = await new RemoteRequest(remote).request<any[]>("instance/section", { instanceUuids: [item.instanceUuid] });
    const instance = Array.isArray(list) ? list.find((entry) => entry.instanceUuid === item.instanceUuid) : null;
    return { nodeAvailable: true, instanceExists: Boolean(instance) };
  } catch {
    return { nodeAvailable: false, instanceExists: false };
  }
}

router.get("/export", permission({ level: ROLE.ADMIN }), async (ctx: Koa.ParameterizedContext) => {
  const users = [];
  for (const user of userSystem.objects.values()) {
    const instances = [];
    for (const item of user.instances) {
      let config: Record<string, any> | undefined;
      try {
        const remote = RemoteServiceSubsystem.getInstance(item.daemonId);
        if (remote?.available) {
          const detail = await new RemoteRequest(remote).request<any>("instance/detail", { instanceUuid: item.instanceUuid });
          if (detail?.config) {
            const exportedConfig: Record<string, any> = { ...detail.config };
            // Use the destination node's normal per-instance directory when restoring.
            delete exportedConfig.cwd;
            config = exportedConfig;
          }
        }
      } catch {
        // Preserve the account's reference; the import preview will mark it unavailable.
      }
      instances.push({ daemonId: item.daemonId, instanceUuid: item.instanceUuid, ...(config ? { config, nickname: config.nickname } : {}) });
    }
    users.push({
      userName: user.userName,
      passWord: user.passWord,
      passWordType: user.passWordType,
      permission: user.permission,
      registerTime: user.registerTime,
      staffRoleId: user.staffRoleId,
      staffPermissions: user.staffPermissions,
      accountExpiresAt: user.accountExpiresAt,
      instances
    });
  }
  const archive = {
    format: FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    includesInstanceFiles: false,
    users
  };
  ctx.set("Content-Type", "application/json; charset=utf-8");
  ctx.set("Content-Disposition", `attachment; filename="mcsm-accounts-${Date.now()}.json"`);
  ctx.body = archive;
});

router.post("/import/preview", permission({ level: ROLE.ADMIN }), async (ctx: Koa.ParameterizedContext) => {
  const archive = validateArchive(ctx.request.body);
  const users = [];
  for (const [userIndex, user] of archive.users.entries()) {
    const instances = [];
    for (const [instanceIndex, item] of user.instances.entries()) {
      const status = await checkInstance(item);
      instances.push({
        key: `${userIndex}:${instanceIndex}`,
        daemonId: item.daemonId,
        instanceUuid: item.instanceUuid,
        nickname: item.nickname || item.config?.nickname || "",
        configAvailable: Boolean(item.config),
        ...status,
        selected: status.nodeAvailable && (!status.instanceExists ? Boolean(item.config) : true)
      });
    }
    users.push({ userName: user.userName, exists: userSystem.existUserName(user.userName), instances });
  }
  ctx.body = { users };
});

router.post("/import", permission({ level: ROLE.ADMIN }), async (ctx: Koa.ParameterizedContext) => {
  const archive = validateArchive(ctx.request.body?.archive);
  const selected = new Set(Array.isArray(ctx.request.body?.selectedInstances)
    ? ctx.request.body.selectedInstances.filter((key: unknown) => typeof key === "string")
    : []);
  const result = {
    imported: 0,
    skippedUsers: [] as string[],
    linkedInstances: 0,
    createdInstances: 0,
    instanceIdMappings: [] as Array<{ userName: string; daemonId: string; sourceInstanceUuid: string; targetInstanceUuid: string; nickname: string }>,
    skippedInstances: [] as string[]
  };

  for (const [userIndex, source] of archive.users.entries()) {
    if (userSystem.existUserName(source.userName)) {
      result.skippedUsers.push(source.userName);
      continue;
    }
    const instance = await userSystem.importAccount({
      userName: source.userName,
      passWord: source.passWord,
      passWordType: Number(source.passWordType),
      permission: Number(source.permission),
      registerTime: typeof source.registerTime === "string" ? source.registerTime : undefined,
      staffRoleId: typeof source.staffRoleId === "string" ? source.staffRoleId : "",
      staffPermissions: Array.isArray(source.staffPermissions) ? source.staffPermissions.filter((value: unknown) => typeof value === "string") : [],
      accountExpiresAt: Number(source.accountExpiresAt) || 0
    });
    result.imported++;
    const links = [];
    for (const [instanceIndex, item] of source.instances.entries()) {
      if (!selected.has(`${userIndex}:${instanceIndex}`)) continue;
      const status = await checkInstance(item);
      if (!status.nodeAvailable) {
        result.skippedInstances.push(`${source.userName}: ${item.instanceUuid}（节点不可用）`);
        continue;
      }
      if (!status.instanceExists) {
        if (!item.config) {
          result.skippedInstances.push(`${source.userName}: ${item.instanceUuid}（无实例配置）`);
          continue;
        }
        try {
          const remote = RemoteServiceSubsystem.getInstance(item.daemonId);
          const created = await new RemoteRequest(remote).request<any>("instance/new", item.config);
          const targetInstanceUuid = String(created?.instanceUuid || "");
          if (!targetInstanceUuid) throw new Error("节点未返回新实例 UUID");
          links.push({ daemonId: item.daemonId, instanceUuid: targetInstanceUuid });
          result.createdInstances++;
          result.linkedInstances++;
          result.instanceIdMappings.push({
            userName: source.userName,
            daemonId: item.daemonId,
            sourceInstanceUuid: item.instanceUuid,
            targetInstanceUuid,
            nickname: String(created?.nickname || item.nickname || item.config.nickname || "")
          });
        } catch (error: any) {
          result.skippedInstances.push(`${source.userName}: ${item.instanceUuid}（创建失败：${error.message}）`);
          continue;
        }
        continue;
      }
      links.push({ daemonId: item.daemonId, instanceUuid: item.instanceUuid });
      result.linkedInstances++;
    }
    if (links.length) await userSystem.edit(instance.uuid, { instances: links });
    operationLogger.log("user_create", {
      operator_ip: ctx.ip,
      operator_name: ctx.session?.["userName"],
      target_user_name: source.userName
    });
  }
  ctx.body = result;
});

export default router;

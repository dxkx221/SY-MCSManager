import Router from "@koa/router";
import Koa from "koa";
import Storage from "../common/storage/sys_storage";
import { ROLE } from "../entity/user";
import permission from "../middleware/permission";
import collaborationService, { INSTANCE_PERMISSION_CATALOG, INSTANCE_ROLE_PERMISSIONS, INSTANCE_ROLE_PRESETS } from "../service/collaboration_service";
import { getUserUuid } from "../service/passport_service";
import userSystem from "../service/user_service";

const router = new Router({ prefix: "/collaboration" });

function currentUser(ctx: Koa.ParameterizedContext) {
  const user = userSystem.getInstance(getUserUuid(ctx));
  if (!user) throw new Error("User not found");
  return user;
}

function ownsInstance(userUuid: string, daemonId: string, instanceUuid: string) {
  return Boolean(userSystem.getInstance(userUuid)?.instances?.some((item) => item.daemonId === daemonId && item.instanceUuid === instanceUuid));
}

/** 平台管理员、实例归属者、以及被授予 instance.members 的协作成员可以管理成员。 */
function canManageInstance(ctx: Koa.ParameterizedContext, daemonId: string, instanceUuid: string) {
  const user = currentUser(ctx);
  return (
    user.permission >= ROLE.ADMIN ||
    ownsInstance(user.uuid, daemonId, instanceUuid) ||
    collaborationService.hasInstanceAccess(user.uuid, daemonId, instanceUuid, "instance.members")
  );
}

function memberView(item: any) {
  return {
    ...item,
    ownerName: userSystem.getInstance(item.ownerUuid)?.userName || "",
    memberName: userSystem.getInstance(item.memberUuid)?.userName || "",
    instanceName: item.instanceUuid
  };
}

function inviteView(item: any) {
  return {
    ...item,
    status: item.status === "pending" && item.expiresAt && item.expiresAt <= Date.now() ? "cancelled" : item.status,
    ownerName: userSystem.getInstance(item.ownerUuid)?.userName || "",
    targetUserName: userSystem.getInstance(item.targetUuid)?.userName || item.targetUserName || ""
  };
}

/** 实例协作的权限目录与角色预设（全部权限 / 观察者 / 自定义）。 */
router.get("/catalog", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = {
    instancePermissions: INSTANCE_PERMISSION_CATALOG,
    instanceRoles: INSTANCE_ROLE_PERMISSIONS,
    rolePresets: INSTANCE_ROLE_PRESETS
  };
});

router.get("/members", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const daemonId = ctx.query.daemonId ? String(ctx.query.daemonId) : undefined;
  const instanceUuid = ctx.query.instanceUuid ? String(ctx.query.instanceUuid) : undefined;
  const owned = collaborationService.listInstanceMembers(user.uuid, daemonId, instanceUuid).map(memberView);
  const now = Date.now();
  const shared = Array.from(collaborationService.members.values())
    .filter((item) => item.memberUuid === user.uuid && item.active && (!item.expiresAt || item.expiresAt > now) && (!daemonId || item.daemonId === daemonId) && (!instanceUuid || item.instanceUuid === instanceUuid))
    .map(memberView);
  ctx.body = { owned, shared };
});

router.post("/invites", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const body = ctx.request.body || {};
  const daemonId = String(body.daemonId || "");
  const instanceUuid = String(body.instanceUuid || "");
  if (!canManageInstance(ctx, daemonId, instanceUuid)) ctx.throw(403, "Instance member permission is required");
  const target = userSystem.getUserByUserName(String(body.userName || ""));
  if (!target) throw new Error("Target user not found");
  if (target.uuid === user.uuid) throw new Error("You cannot invite yourself");
  if (ownsInstance(target.uuid, daemonId, instanceUuid)) throw new Error("Target user already owns this instance");
  const invite = await collaborationService.createInvite({
    ownerUuid: user.uuid,
    targetUuid: target.uuid,
    targetUserName: target.userName,
    daemonId,
    instanceUuid,
    role: String(body.role || "viewer"),
    permissions: body.permissions,
    expiresAt: Math.max(0, Number(body.expiresAt) || 0)
  });
  // 无论新建还是「重新发送」已有待处理邀请，都要再写一条通知：
  // 旧逻辑把 createInvite 抛错排在通知之前，导致重复邀请时通知完全不写，
  // 被邀请人自然看不到任何信息。
  const owned = user.instances?.find(
    (item) => item.daemonId === daemonId && item.instanceUuid === instanceUuid
  );
  const instanceLabel = owned?.instanceInfo?.nickname || instanceUuid;
  await collaborationService.addNotification(
    target.uuid,
    "instance.invite",
    "实例协作邀请",
    `${user.userName} 邀请你协作实例 ${instanceLabel}`
  );
  ctx.body = inviteView(invite);
});

router.get("/invites", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  ctx.body = Array.from(collaborationService.invites.values())
    .filter((item) => item.ownerUuid === user.uuid || item.targetUuid === user.uuid)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(inviteView);
});

/**
 * 撤销（删除）一条自己发出的待处理邀请。
 *
 * 前端原先只有 accept/reject，没有撤回入口；配合 expiresAt: 0 的永不过期
 * 邀请，发起者一旦遇到对方不处理就永久卡住。这个接口让发起者可以自行清理
 * 后重发。只允许撤销自己发出且仍处于 pending 的邀请。
 */
router.delete("/invites/:id", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const invite = collaborationService.invites.get(String(ctx.params.id));
  if (!invite || invite.ownerUuid !== user.uuid) throw new Error("Invite not found");
  if (invite.status !== "pending") throw new Error("Invite is no longer pending");
  invite.status = "cancelled";
  invite.handledAt = Date.now();
  await Storage.getStorage().store("CollaborationInvite", invite.id, invite);
  ctx.body = true;
});

router.post("/invites/:id/handle", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const invite = collaborationService.invites.get(String(ctx.params.id));
  if (!invite || invite.targetUuid !== user.uuid) throw new Error("Invite not found");
  if (invite.status !== "pending") throw new Error("Invite is no longer valid");
  if (invite.expiresAt && invite.expiresAt <= Date.now()) {
    invite.status = "cancelled";
    invite.handledAt = Date.now();
    await Storage.getStorage().store("CollaborationInvite", invite.id, invite);
    ctx.throw(409, "Invite is no longer valid");
  }
  if (Boolean(ctx.request.body?.accept)) {
    ctx.body = memberView(await collaborationService.acceptInvite(invite, user.uuid));
    await collaborationService.addNotification(invite.ownerUuid, "instance.invite.accepted", "协作邀请已接受", `${user.userName} 已接受实例 ${invite.instanceUuid} 的协作`);
  } else {
    invite.status = "rejected";
    invite.handledAt = Date.now();
    await Storage.getStorage().store("CollaborationInvite", invite.id, invite);
    ctx.body = inviteView(invite);
    await collaborationService.addNotification(invite.ownerUuid, "instance.invite.rejected", "协作邀请已拒绝", `${user.userName} 拒绝了实例 ${invite.instanceUuid} 的协作`);
  }
});

router.put("/members/:id", permission({ level: ROLE.USER }), async (ctx) => {
  const member = collaborationService.members.get(String(ctx.params.id));
  if (!member || !canManageInstance(ctx, member.daemonId, member.instanceUuid)) ctx.throw(403, "Instance member permission is required");

  // 防自我提权：只有实例归属者或管理员才能修改「成员自己」那条记录。
  // 否则一个只被授予 instance.members 的成员，可以把自己的 permissions
  // 直接改成全部权限，等同于把自己升成实例拥有者。
  if (member!.memberUuid === currentUser(ctx).uuid) {
    const user = currentUser(ctx);
    const isOwnerOrAdmin =
      user.permission >= ROLE.ADMIN || ownsInstance(user.uuid, member!.daemonId, member!.instanceUuid);
    if (!isOwnerOrAdmin) ctx.throw(403, "You cannot modify your own membership");
  }

  ctx.body = memberView(await collaborationService.updateMember(member!.id, ctx.request.body || {}));
});

router.delete("/members/:id", permission({ level: ROLE.USER }), async (ctx) => {
  const member = collaborationService.members.get(String(ctx.params.id));
  if (!member || !canManageInstance(ctx, member.daemonId, member.instanceUuid)) ctx.throw(403, "Instance member permission is required");
  await collaborationService.deleteMember(member!.id);
  ctx.body = true;
});

router.get("/notifications", permission({ level: ROLE.USER }), async (ctx) => {
  const userUuid = getUserUuid(ctx);
  ctx.body = Array.from(collaborationService.notifications.values())
    .filter((item) => item.userUuid === userUuid)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 100);
});

router.post("/notifications/:id/read", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = await collaborationService.markNotificationRead(String(ctx.params.id), getUserUuid(ctx));
});

export default router;

import Router from "@koa/router";
import Koa from "koa";
import formidable from "formidable";
import { promises as nativeFs } from "fs";
import * as fs from "fs-extra";
import path from "path";
import { v4 } from "uuid";
import { PERSISTENT_UPLOAD_DIR_PATH } from "../const";
import { SocialMessageKind } from "../entity/social";
import { ROLE } from "../entity/user";
import permission from "../middleware/permission";
import { getUserUuid } from "../service/passport_service";
import socialService, { DIRECT_MESSAGE_RETENTION, MESSAGE_RECALL_WINDOW, PUBLIC_MESSAGE_RETENTION, SOCIAL_MOMENT_IMAGE_SIZE_LIMIT, SOCIAL_P2P_FILE_SIZE_LIMIT, SOCIAL_VIDEO_SIZE_LIMIT } from "../service/social_service";
import userSystem from "../service/user_service";
import collaborationService from "../service/collaboration_service";

const router = new Router({ prefix: "/social" });

function currentUser(ctx: Koa.ParameterizedContext) {
  const user = userSystem.getInstance(getUserUuid(ctx));
  if (!user) throw new Error("User not found");
  return user;
}

function messageKind(value: unknown): SocialMessageKind {
  if (value === "public" || value === "private" || value === "group") return value;
  throw new Error("Invalid conversation type");
}

function userView(uuid: string) {
  const user = userSystem.getInstance(uuid);
  return user ? { uuid: user.uuid, userName: user.userName } : { uuid, userName: "" };
}

function groupView(group: any) {
  return { ...group, members: group.memberUuids.map(userView) };
}

function friendRequestView(item: any) {
  return { ...item, requester: userView(item.requesterUuid), target: userView(item.targetUuid) };
}

function joinRequestView(item: any) {
  const group = socialService.groups.get(item.groupId);
  return { ...item, requester: userView(item.requesterUuid), groupName: group?.name || "", groupNumber: group?.groupNumber || "" };
}

function momentView(item: any) {
  return { ...item, replies: socialService.listMomentReplies(item.id) };
}

function socialMediaType(buffer: Buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { extension: "png", kind: "image" as const };
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { extension: "jpg", kind: "image" as const };
  if (buffer.length >= 6 && ["GIF87a", "GIF89a"].includes(buffer.subarray(0, 6).toString("ascii"))) return { extension: "gif", kind: "image" as const };
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") return { extension: "webp", kind: "image" as const };
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString("ascii") === "ftyp") return { extension: "mp4", kind: "video" as const };
  if (buffer.length >= 4 && buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return { extension: "webm", kind: "video" as const };
  return null;
}

function requireModerator(ctx: Koa.ParameterizedContext) {
  const user = currentUser(ctx);
  if (!collaborationService.userHasStaffPermission(user, "social.moderate")) ctx.throw(403, "Social moderation permission is required");
  return user;
}

router.get("/bootstrap", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  ctx.body = {
    currentUser: userView(user.uuid),
    groups: socialService.listGroups(user.uuid).map(groupView),
    friends: socialService.listFriends(user.uuid).map(userView),
    friendRequests: socialService.listFriendRequests(user.uuid).map(friendRequestView),
    groupJoinRequests: socialService.listGroupJoinRequests(user.uuid).map(joinRequestView),
    moments: socialService.listMoments().map(momentView),
    retention: { public: PUBLIC_MESSAGE_RETENTION, private: DIRECT_MESSAGE_RETENTION, group: DIRECT_MESSAGE_RETENTION },
    peerFileTransfer: { maxFileSize: SOCIAL_P2P_FILE_SIZE_LIMIT, privateOnly: true },
    recallWindow: MESSAGE_RECALL_WINDOW
    , activeBan: await socialService.activeBan(user.uuid),
    reports: socialService.listOwnReports(user.uuid),
    appeals: socialService.listOwnAppeals(user.uuid),
    warnings: Array.from(collaborationService.notifications.values())
      .filter((item) => item.userUuid === user.uuid && item.type.startsWith("social.warning"))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 20)
  };
});

router.post("/warnings/:id/read", permission({ level: ROLE.USER }), async (ctx) => {
  const item = collaborationService.notifications.get(String(ctx.params.id));
  if (!item || !item.type.startsWith("social.warning")) {
    ctx.throw(404, "Social warning not found");
    return;
  }
  ctx.body = await collaborationService.markNotificationRead(item.id, currentUser(ctx).uuid);
});

router.get("/users", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const query = String(ctx.query.query || "").trim().toLowerCase();
  if (!query) return (ctx.body = []);
  ctx.body = Array.from(userSystem.objects.values())
    .filter((item) => item.uuid !== user.uuid && item.permission >= ROLE.USER && item.userName.toLowerCase().includes(query))
    .slice(0, 20)
    .map((item) => userView(item.uuid));
});

router.get("/messages", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  ctx.body = await socialService.listMessages(user.uuid, messageKind(ctx.query.kind), String(ctx.query.target || ""), Math.max(0, Number(ctx.query.after) || 0));
});

router.get("/sync", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = await socialService.syncMessages(currentUser(ctx).uuid, Math.max(0, Number(ctx.query.after) || 0));
});

router.get("/moderation/messages", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const after = Math.max(0, Number(ctx.query.after) || 0);
  const kind = String(ctx.query.kind || "");
  const query = String(ctx.query.query || "");
  const messages = await socialService.listModerationMessages(after, kind, query);
  await collaborationService.log(user.uuid, user.userName, "social.moderation.view", "social", JSON.stringify({ count: messages.length, after, kind, query: query.slice(0, 100) }), ctx.ip);
  ctx.body = messages;
});

router.get("/moderation/conversations", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const conversations = (await socialService.listModerationConversations()).map((item) => {
    const participants = item.participantUuids.map(userView);
    const participantNames = participants.map((participant) => participant.userName || participant.uuid);
    return {
      ...item,
      participants,
      title: item.kind === "public"
        ? "公共聊天"
        : item.kind === "group"
          ? item.groupName || "未命名群聊"
          : participantNames.join(" 与 "),
      subtitle: item.kind === "public"
        ? "平台公共聊天"
        : item.kind === "group"
          ? `群号 ${item.groupNumber} · ${item.memberCount} 位成员`
          : "用户私聊"
    };
  }).sort((left, right) => {
    const order = { public: 0, private: 1, group: 2 };
    const kindOrder = order[left.kind] - order[right.kind];
    return kindOrder || left.title.localeCompare(right.title, "zh-CN");
  });
  await collaborationService.log(user.uuid, user.userName, "social.moderation.conversations.view", "social", JSON.stringify({ count: conversations.length }), ctx.ip);
  ctx.body = conversations;
});

router.get("/moderation/conversations/:id/messages", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const conversationId = String(ctx.params.id || "");
  const messages = await socialService.listModerationConversationMessages(conversationId);
  await collaborationService.log(user.uuid, user.userName, "social.moderation.conversation.view", conversationId, JSON.stringify({ count: messages.length }), ctx.ip);
  ctx.body = messages.map((item) => ({ ...item, ...socialService.moderationTargetView(user, item.senderUuid) }));
});

router.post("/moderation/warnings", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const targetType = ctx.request.body?.targetType === "group" ? "group" : "user";
  const content = String(ctx.request.body?.content || "").trim().slice(0, 1000);
  if (!content) ctx.throw(400, "Warning content is required");
  if (targetType === "group") {
    const group = socialService.groups.get(String(ctx.request.body?.groupId || ""));
    if (!group) {
      ctx.throw(404, "Group not found");
      return;
    }
    await Promise.all(group.memberUuids.map((uuid) => collaborationService.addNotification(uuid, "social.warning.group", `群聊监管警告：${group.name}`, content)));
    await collaborationService.log(user.uuid, user.userName, "social.warning.group", group.id, JSON.stringify({ groupNumber: group.groupNumber, memberCount: group.memberUuids.length, content }), ctx.ip);
    ctx.body = { targetType, groupId: group.id, recipientCount: group.memberUuids.length };
    return;
  }
  const target = userSystem.getInstance(String(ctx.request.body?.userUuid || ""));
  if (!target || target.permission < ROLE.USER) {
    ctx.throw(404, "User not found");
    return;
  }
  const blockedReason = socialService.moderationTargetError(user, target);
  if (blockedReason) ctx.throw(400, blockedReason);
  const notice = await collaborationService.addNotification(target.uuid, "social.warning.user", "平台聊天监管警告", content);
  await collaborationService.log(user.uuid, user.userName, "social.warning.user", target.uuid, JSON.stringify({ notificationId: notice.id, content }), ctx.ip);
  ctx.body = notice;
});

router.get("/moderation/groups", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const suspendedOnly = String(ctx.query.suspendedOnly || "") === "true";
  const groups = await socialService.listModerationGroups(suspendedOnly);
  await collaborationService.log(user.uuid, user.userName, "social.groups.moderation.view", "social", JSON.stringify({ count: groups.length, suspendedOnly }), ctx.ip);
  ctx.body = groups.map(groupView);
});

router.post("/moderation/groups/:id/suspend", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const group = await socialService.suspendGroup(user, String(ctx.params.id), ctx.request.body);
  await Promise.all(group.memberUuids.map((uuid) => collaborationService.addNotification(uuid, "social.warning.group-suspended", `群聊已被平台暂停：${group.name}`, group.suspensionReason)));
  await collaborationService.log(user.uuid, user.userName, "social.group.suspend", group.id, JSON.stringify({ groupNumber: group.groupNumber, suspendedUntil: group.suspendedUntil, reason: group.suspensionReason }), ctx.ip);
  ctx.body = groupView(group);
});

router.delete("/moderation/groups/:id/suspend", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const group = await socialService.liftGroupSuspension(String(ctx.params.id));
  await Promise.all(group.memberUuids.map((uuid) => collaborationService.addNotification(uuid, "social.warning.group-restored", `群聊已恢复：${group.name}`, "平台已解除该群聊的暂停状态。")));
  await collaborationService.log(user.uuid, user.userName, "social.group.suspension.lift", group.id, JSON.stringify({ groupNumber: group.groupNumber }), ctx.ip);
  ctx.body = groupView(group);
});

router.post("/reports", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = await socialService.createReport(currentUser(ctx), ctx.request.body);
});

router.get("/reports/mine", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = socialService.listOwnReports(currentUser(ctx).uuid);
});

router.get("/ban/me", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = await socialService.activeBan(currentUser(ctx).uuid);
});

router.post("/appeals", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = await socialService.createAppeal(currentUser(ctx), ctx.request.body?.content);
});

router.get("/appeals/mine", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = socialService.listOwnAppeals(currentUser(ctx).uuid);
});

router.get("/moderation/reports", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const status = String(ctx.query.status || "");
  const items = socialService.listReports(status);
  await collaborationService.log(user.uuid, user.userName, "social.reports.view", "social", JSON.stringify({ count: items.length, status }), ctx.ip);
  ctx.body = items.map((item) => ({ ...item, ...socialService.moderationTargetView(user, item.targetUserUuid) }));
});

router.post("/moderation/reports/:id/resolve", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const item = await socialService.resolveReport(user, String(ctx.params.id), ctx.request.body);
  await collaborationService.log(user.uuid, user.userName, "social.report.resolve", item.targetUserUuid, JSON.stringify({ reportId: item.id, status: item.status, resolution: item.resolution }), ctx.ip);
  ctx.body = item;
});

router.get("/moderation/bans", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const activeOnly = String(ctx.query.activeOnly || "") === "true";
  const items = await socialService.listBans(activeOnly);
  await collaborationService.log(user.uuid, user.userName, "social.bans.view", "social", JSON.stringify({ count: items.length, activeOnly }), ctx.ip);
  ctx.body = items.map((item) => ({ ...item, ...socialService.moderationTargetView(user, item.userUuid) }));
});

router.post("/moderation/bans", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const item = await socialService.createBan(user, ctx.request.body);
  await collaborationService.log(user.uuid, user.userName, "social.ban.create", item.userUuid, JSON.stringify({ banId: item.id, expiresAt: item.expiresAt, reason: item.reason, reportId: item.reportId }), ctx.ip);
  ctx.body = item;
});

router.delete("/moderation/bans/:id", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const item = await socialService.liftBan(user, String(ctx.params.id));
  await collaborationService.log(user.uuid, user.userName, "social.ban.lift", item.userUuid, JSON.stringify({ banId: item.id }), ctx.ip);
  ctx.body = item;
});

router.get("/moderation/appeals", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const status = String(ctx.query.status || "");
  const items = socialService.listAppeals(status);
  await collaborationService.log(user.uuid, user.userName, "social.appeals.view", "social", JSON.stringify({ count: items.length, status }), ctx.ip);
  ctx.body = items.map((item) => ({ ...item, ...socialService.moderationTargetView(user, item.userUuid) }));
});

router.post("/moderation/appeals/:id/resolve", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = requireModerator(ctx);
  const item = await socialService.resolveAppeal(user, String(ctx.params.id), ctx.request.body);
  await collaborationService.log(user.uuid, user.userName, "social.appeal.resolve", item.userUuid, JSON.stringify({ appealId: item.id, status: item.status, response: item.response }), ctx.ip);
  ctx.body = item;
});

router.post("/messages", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  ctx.body = await socialService.sendMessage(user, messageKind(ctx.request.body?.kind), String(ctx.request.body?.target || ""), ctx.request.body?.content, ctx.request.body?.mediaUrls, ctx.request.body?.fileTransfer);
});

router.get("/transfers/signals", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = socialService.drainTransferSignals(currentUser(ctx).uuid);
});

router.post("/transfers/signals", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = await socialService.queueTransferSignal(currentUser(ctx), ctx.request.body);
});

router.post("/transfers/:id/status", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = await socialService.updateFileTransferStatus(currentUser(ctx), String(ctx.params.id), ctx.request.body?.status);
});

router.post("/messages/:id/recall", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = await socialService.recallMessage(currentUser(ctx), String(ctx.params.id));
});

router.post("/friends/requests", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = friendRequestView(await socialService.createFriendRequest(currentUser(ctx), String(ctx.request.body?.targetUuid || ""), ctx.request.body?.message));
});

router.post("/friends/requests/:id/handle", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = friendRequestView(await socialService.handleFriendRequest(currentUser(ctx).uuid, String(ctx.params.id), Boolean(ctx.request.body?.accept)));
});

router.delete("/friends/:uuid", permission({ level: ROLE.USER }), async (ctx) => {
  await socialService.removeFriend(currentUser(ctx).uuid, String(ctx.params.uuid));
  ctx.body = true;
});

router.get("/groups", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = socialService.listGroups(currentUser(ctx).uuid).map(groupView);
});

router.post("/groups", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = groupView(await socialService.createGroup(currentUser(ctx), ctx.request.body?.name, ctx.request.body?.memberUuids));
});

router.get("/groups/search", permission({ level: ROLE.USER }), async (ctx) => {
  const group = socialService.findGroupByNumber(String(ctx.query.groupNumber || "").trim());
  ctx.body = group ? { id: group.id, groupNumber: group.groupNumber, name: group.name, memberCount: group.memberUuids.length, joined: group.memberUuids.includes(currentUser(ctx).uuid) } : null;
});

router.post("/groups/join-requests", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = joinRequestView(await socialService.createGroupJoinRequest(currentUser(ctx), String(ctx.request.body?.groupNumber || "").trim(), ctx.request.body?.message));
});

router.post("/groups/join-requests/:id/handle", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = joinRequestView(await socialService.handleGroupJoinRequest(currentUser(ctx).uuid, String(ctx.params.id), Boolean(ctx.request.body?.accept)));
});

router.put("/groups/:id", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = groupView(await socialService.updateGroup(currentUser(ctx).uuid, String(ctx.params.id), ctx.request.body?.name, ctx.request.body?.memberUuids));
});

router.put("/groups/:id/administrators/:uuid", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = groupView(await socialService.setGroupAdministrator(currentUser(ctx).uuid, String(ctx.params.id), String(ctx.params.uuid), Boolean(ctx.request.body?.enabled)));
});

router.delete("/groups/:id/members/:uuid", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = groupView(await socialService.removeGroupMember(currentUser(ctx).uuid, String(ctx.params.id), String(ctx.params.uuid)));
});

router.post("/groups/:id/transfer", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = groupView(await socialService.transferGroup(currentUser(ctx).uuid, String(ctx.params.id), String(ctx.request.body?.targetUuid || "")));
});

router.delete("/groups/:id/leave", permission({ level: ROLE.USER }), async (ctx) => {
  await socialService.leaveGroup(currentUser(ctx).uuid, String(ctx.params.id));
  ctx.body = true;
});

router.delete("/groups/:id", permission({ level: ROLE.USER }), async (ctx) => {
  await socialService.deleteGroup(currentUser(ctx).uuid, String(ctx.params.id));
  ctx.body = true;
});

router.get("/moments", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = socialService.listMoments().map(momentView);
});

router.post("/moments", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = momentView(await socialService.createMoment(currentUser(ctx), ctx.request.body?.content, ctx.request.body?.imageUrls));
});

router.post("/moments/:id/replies", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = await socialService.createMomentReply(currentUser(ctx), String(ctx.params.id), ctx.request.body?.content);
});

router.delete("/moments/:id/replies/:replyId", permission({ level: ROLE.USER }), async (ctx) => {
  await socialService.deleteMomentReply(currentUser(ctx), String(ctx.params.id), String(ctx.params.replyId));
  ctx.body = true;
});

router.delete("/moments/:id", permission({ level: ROLE.USER }), async (ctx) => {
  await socialService.deleteMoment(currentUser(ctx), String(ctx.params.id));
  ctx.body = true;
});

router.post("/media", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  await socialService.registerMediaUpload(user.uuid);
  const files = ctx.request.files?.file;
  const file = (Array.isArray(files) ? files[0] : files) as formidable.File | undefined;
  try {
    if (!file?.filepath || !fs.existsSync(file.filepath)) throw new Error("A media file is required");
    if (file.size <= 0 || file.size > SOCIAL_VIDEO_SIZE_LIMIT) throw new Error("Media files must be no larger than 50 MB");
    const handle = await nativeFs.open(file.filepath, "r");
    const header = Buffer.alloc(16);
    try {
      await handle.read(header, 0, header.length, 0);
    } finally {
      await handle.close();
    }
    const mediaType = socialMediaType(header);
    if (!mediaType) throw new Error("Only JPEG, PNG, GIF, WebP, MP4, and WebM files are supported");
    if (mediaType.kind === "image" && file.size > SOCIAL_MOMENT_IMAGE_SIZE_LIMIT) throw new Error("Images must be no larger than 5 MB");
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(user.uuid)) throw new Error("Invalid user identifier");
    const fileName = `${v4().replace(/-/g, "")}.${mediaType.extension}`;
    const directory = path.join(PERSISTENT_UPLOAD_DIR_PATH, "social", user.uuid);
    await fs.ensureDir(directory);
    await fs.move(file.filepath, path.join(directory, fileName), { overwrite: false });
    ctx.body = `/upload_files/social/${user.uuid}/${fileName}`;
  } finally {
    const pending = Array.isArray(files) ? files : file ? [file] : [];
    await Promise.all(pending.map((item) => item?.filepath ? fs.remove(item.filepath) : Promise.resolve()));
  }
});

router.delete("/media", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  await socialService.removeOwnedMedia(user.uuid, ctx.request.body?.url);
  ctx.body = true;
});

export default router;

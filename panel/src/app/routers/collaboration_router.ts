import Router from "@koa/router";
import Koa from "koa";
import Storage from "../common/storage/sys_storage";
import { ROLE } from "../entity/user";
import permission from "../middleware/permission";
import collaborationService, { INSTANCE_PERMISSION_CATALOG, INSTANCE_ROLE_PERMISSIONS, STAFF_PERMISSION_CATALOG } from "../service/collaboration_service";
import { getUserUuid } from "../service/passport_service";
import userSystem from "../service/user_service";
import { moderateTicket } from "../service/ticket_moderation_service";

const router = new Router({ prefix: "/collaboration" });

function currentUser(ctx: Koa.ParameterizedContext) {
  const user = userSystem.getInstance(getUserUuid(ctx));
  if (!user) throw new Error("User not found");
  return user;
}

function ownsInstance(userUuid: string, daemonId: string, instanceUuid: string) {
  return Boolean(userSystem.getInstance(userUuid)?.instances?.some((item) => item.daemonId === daemonId && item.instanceUuid === instanceUuid));
}

function canManageInstance(ctx: Koa.ParameterizedContext, daemonId: string, instanceUuid: string) {
  const user = currentUser(ctx);
  return (
    (user.permission >= 10 && !user.staffRoleId) ||
    collaborationService.userHasStaffPermission(user, "instances.members") ||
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

function ticketView(item: any) {
  return {
    ...item,
    messages: item.messages || [],
    creatorName: userSystem.getInstance(item.creatorUuid)?.userName || "",
    assigneeName: userSystem.getInstance(item.assigneeUuid)?.userName || "",
    reviewedByName: userSystem.getInstance(item.reviewedByUuid)?.userName || ""
  };
}

router.get("/catalog", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = { staffPermissions: STAFF_PERMISSION_CATALOG, instancePermissions: INSTANCE_PERMISSION_CATALOG, instanceRoles: INSTANCE_ROLE_PERMISSIONS };
});

router.get("/roles", permission({ level: ROLE.ADMIN }), async (ctx) => {
  ctx.body = Array.from(collaborationService.roles.values()).sort((a, b) => Number(b.builtIn) - Number(a.builtIn) || a.name.localeCompare(b.name));
});

router.post("/roles", permission({ level: ROLE.ADMIN }), async (ctx) => {
  ctx.body = await collaborationService.saveRole(ctx.request.body || {});
});

router.put("/roles/:id", permission({ level: ROLE.ADMIN }), async (ctx) => {
  ctx.body = await collaborationService.saveRole(ctx.request.body || {}, String(ctx.params.id));
});

router.delete("/roles/:id", permission({ level: ROLE.ADMIN }), async (ctx) => {
  await collaborationService.deleteRole(String(ctx.params.id));
  ctx.body = true;
});

router.put("/staff/:uuid", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const target = userSystem.getInstance(String(ctx.params.uuid));
  if (!target) throw new Error("User not found");
  const body = ctx.request.body || {};
  await userSystem.edit(target.uuid, {
    permission: body.staffRoleId ? ROLE.ADMIN : Number(body.permission ?? target.permission),
    staffRoleId: body.staffRoleId || "",
    staffPermissions: collaborationService.normalizePermissions(body.staffPermissions, STAFF_PERMISSION_CATALOG),
    loginIpWhitelist: body.loginIpWhitelist,
    accountExpiresAt: body.accountExpiresAt,
    force2FA: body.force2FA
  });
  await collaborationService.log(getUserUuid(ctx), String(ctx.session?.userName || ""), "staff.update", target.uuid, JSON.stringify({ staffRoleId: body.staffRoleId || "" }), ctx.ip);
  ctx.body = true;
});

router.get("/members", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const daemonId = ctx.query.daemonId ? String(ctx.query.daemonId) : undefined;
  const instanceUuid = ctx.query.instanceUuid ? String(ctx.query.instanceUuid) : undefined;
  const owned = collaborationService.listInstanceMembers(user.uuid, daemonId, instanceUuid).map(memberView);
  const now = Date.now();
  const shared = Array.from(collaborationService.members.values()).filter((item) => item.memberUuid === user.uuid && item.active && (!item.expiresAt || item.expiresAt > now) && (!daemonId || item.daemonId === daemonId) && (!instanceUuid || item.instanceUuid === instanceUuid)).map(memberView);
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
  const invite = await collaborationService.createInvite({ ownerUuid: user.uuid, targetUuid: target.uuid, targetUserName: target.userName, daemonId, instanceUuid, role: String(body.role || "viewer"), permissions: body.permissions, expiresAt: Math.max(0, Number(body.expiresAt) || 0) });
  await collaborationService.addNotification(target.uuid, "instance.invite", "Instance collaboration invitation", `${user.userName} invited you to collaborate on instance ${instanceUuid}`);
  await collaborationService.log(user.uuid, user.userName, "invite.create", invite.id, JSON.stringify({ target: target.userName, daemonId, instanceUuid }), ctx.ip);
  ctx.body = invite;
});

router.get("/invites", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  ctx.body = Array.from(collaborationService.invites.values()).filter((item) => item.ownerUuid === user.uuid || item.targetUuid === user.uuid).sort((a, b) => b.createdAt - a.createdAt).map(inviteView);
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
    ctx.body = await collaborationService.acceptInvite(invite, user.uuid);
    await collaborationService.addNotification(invite.ownerUuid, "instance.invite.accepted", "Collaboration invitation accepted", `${user.userName} accepted access to instance ${invite.instanceUuid}`);
  } else {
    invite.status = "rejected";
    invite.handledAt = Date.now();
    await Storage.getStorage().store("CollaborationInvite", invite.id, invite);
    ctx.body = invite;
    await collaborationService.addNotification(invite.ownerUuid, "instance.invite.rejected", "Collaboration invitation declined", `${user.userName} declined access to instance ${invite.instanceUuid}`);
  }
  await collaborationService.log(user.uuid, user.userName, "invite.handle", invite.id, String(invite.status), ctx.ip);
});

router.put("/members/:id", permission({ level: ROLE.USER }), async (ctx) => {
  const member = collaborationService.members.get(String(ctx.params.id));
  if (!member || !canManageInstance(ctx, member.daemonId, member.instanceUuid)) ctx.throw(403, "Instance member permission is required");
  const updated = await collaborationService.updateMember(member!.id, ctx.request.body || {});
  const user = currentUser(ctx);
  await collaborationService.log(user.uuid, user.userName, "member.update", updated.id, JSON.stringify({ role: updated.role, active: updated.active, expiresAt: updated.expiresAt }), ctx.ip);
  ctx.body = updated;
});

router.delete("/members/:id", permission({ level: ROLE.USER }), async (ctx) => {
  const member = collaborationService.members.get(String(ctx.params.id));
  if (!member || !canManageInstance(ctx, member.daemonId, member.instanceUuid)) ctx.throw(403, "Instance member permission is required");
  if (member!.sourceTicketId) ctx.throw(409, "Ticket support access must be managed from the ticket");
  await collaborationService.deleteMember(member!.id);
  const user = currentUser(ctx);
  await collaborationService.log(user.uuid, user.userName, "member.delete", member!.id, JSON.stringify({ memberUuid: member!.memberUuid, instanceUuid: member!.instanceUuid }), ctx.ip);
  ctx.body = true;
});

router.get("/approvals", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const canReview = collaborationService.userHasStaffPermission(user, "approvals.review");
  ctx.body = Array.from(collaborationService.approvals.values()).filter((item) => canReview || item.requesterUuid === user.uuid).sort((a, b) => b.createdAt - a.createdAt);
});

router.post("/approvals", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  ctx.body = await collaborationService.createApproval({ requesterUuid: user.uuid, type: String(ctx.request.body?.type || "general"), target: String(ctx.request.body?.target || ""), reason: String(ctx.request.body?.reason || "").slice(0, 1000) });
});

router.post("/approvals/:id/handle", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = currentUser(ctx);
  if (!collaborationService.userHasStaffPermission(user, "approvals.review")) ctx.throw(403, "Approval review permission is required");
  const approval = await collaborationService.handleApproval(String(ctx.params.id), user.uuid, Boolean(ctx.request.body?.approved));
  await collaborationService.log(user.uuid, user.userName, "approval.handle", approval.id, approval.status, ctx.ip);
  ctx.body = approval;
});

router.get("/tickets", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const manage = collaborationService.userHasStaffPermission(user, "tickets.manage");
  const review = collaborationService.userHasStaffPermission(user, "tickets.review");
  ctx.body = Array.from(collaborationService.tickets.values()).filter((item) => manage || review || item.creatorUuid === user.uuid || item.assigneeUuid === user.uuid).sort((a, b) => b.updatedAt - a.updatedAt).map(ticketView);
});

router.get("/tickets/mine", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  ctx.body = Array.from(collaborationService.tickets.values()).filter((item) => item.creatorUuid === user.uuid).sort((a, b) => b.updatedAt - a.updatedAt).map(ticketView);
});

router.get("/tickets/review-queue", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  if (!collaborationService.userHasStaffPermission(user, "tickets.review")) ctx.throw(403, "Ticket review permission is required");
  ctx.body = Array.from(collaborationService.tickets.values()).filter((item) => item.reviewStatus === "pending" || item.reviewStatus === "spam").sort((a, b) => b.updatedAt - a.updatedAt).map(ticketView);
});

router.post("/tickets", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const daemonId = String(ctx.request.body?.daemonId || "");
  const instanceUuid = String(ctx.request.body?.instanceUuid || "");
  if (daemonId && instanceUuid && !ownsInstance(user.uuid, daemonId, instanceUuid)) ctx.throw(403, "Only the instance owner can request temporary support access");
  const subject = String(ctx.request.body?.subject || "");
  const content = String(ctx.request.body?.content || "");
  const moderation = await moderateTicket(subject, content);
  const ticket = await collaborationService.createTicket({ creatorUuid: user.uuid, daemonId, instanceUuid, subject, content, reviewStatus: moderation.reviewStatus, validityScore: moderation.score, validityNote: moderation.note });
  await collaborationService.log(user.uuid, user.userName, "ticket.create", ticket.id, JSON.stringify({ daemonId, instanceUuid, subject: ticket.subject, reviewStatus: ticket.reviewStatus, validityScore: ticket.validityScore }), ctx.ip);
  ctx.body = ticketView(ticket);
});

router.post("/tickets/:id/review", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  if (!collaborationService.userHasStaffPermission(user, "tickets.review")) ctx.throw(403, "Ticket review permission is required");
  const approved = Boolean(ctx.request.body?.approved);
  const updated = await collaborationService.reviewTicket(String(ctx.params.id), user.uuid, approved);
  await collaborationService.addNotification(updated.creatorUuid, approved ? "ticket.approved" : "ticket.rejected", approved ? "Support ticket approved" : "Support ticket rejected", `${updated.subject} ${approved ? "has been approved" : "was rejected"}`);
  await collaborationService.log(user.uuid, user.userName, approved ? "ticket.approve" : "ticket.reject", updated.id, "", ctx.ip);
  ctx.body = ticketView(updated);
});

router.put("/tickets/:id", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const ticket = collaborationService.tickets.get(String(ctx.params.id));
  const manage = collaborationService.userHasStaffPermission(user, "tickets.manage");
  if (!ticket) return ctx.throw(404, "Ticket not found");
  if (!manage || ticket.assigneeUuid !== user.uuid) ctx.throw(403, "Assigned ticket permission is required");
  const temporaryAccessUntil = Math.max(0, Number(ctx.request.body?.temporaryAccessUntil) || 0);
  const updated = await collaborationService.updateTicket(ticket.id, { temporaryAccessUntil });
  await collaborationService.log(user.uuid, user.userName, "ticket.access.update", updated.id, JSON.stringify({ temporaryAccessUntil }), ctx.ip);
  ctx.body = ticketView(updated);
});

router.post("/tickets/:id/claim", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  if (!collaborationService.userHasStaffPermission(user, "tickets.manage")) ctx.throw(403, "Ticket management permission is required");
  const updated = await collaborationService.claimTicket(String(ctx.params.id), user.uuid);
  await collaborationService.addNotification(updated.creatorUuid, "ticket.claimed", "Support ticket accepted", `${user.userName} is now handling ${updated.subject}`);
  await collaborationService.log(user.uuid, user.userName, "ticket.claim", updated.id, "", ctx.ip);
  ctx.body = ticketView(updated);
});

router.post("/tickets/:id/reply", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const ticket = collaborationService.tickets.get(String(ctx.params.id));
  const manage = collaborationService.userHasStaffPermission(user, "tickets.manage");
  if (!ticket) return ctx.throw(404, "Ticket not found");
  if (!manage && ticket.creatorUuid !== user.uuid) ctx.throw(403, "Ticket permission is required");
  if (manage && ticket.assigneeUuid !== user.uuid) ctx.throw(403, "Claim the ticket before replying");
  const updated = await collaborationService.replyTicket(ticket.id, user, String(ctx.request.body?.content || ""), manage);
  const recipientUuid = manage ? updated.creatorUuid : updated.assigneeUuid;
  if (recipientUuid) await collaborationService.addNotification(recipientUuid, "ticket.reply", "New support ticket reply", `${user.userName} replied to ${updated.subject}`);
  await collaborationService.log(user.uuid, user.userName, "ticket.reply", updated.id, "", ctx.ip);
  ctx.body = ticketView(updated);
});

router.post("/tickets/:id/close", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const ticket = collaborationService.tickets.get(String(ctx.params.id));
  const manage = collaborationService.userHasStaffPermission(user, "tickets.manage");
  if (!ticket) return ctx.throw(404, "Ticket not found");
  if (ticket.creatorUuid !== user.uuid && (!manage || ticket.assigneeUuid !== user.uuid)) ctx.throw(403, "Ticket permission is required");
  const updated = await collaborationService.closeTicket(ticket.id);
  const recipientUuid = user.uuid === updated.creatorUuid ? updated.assigneeUuid : updated.creatorUuid;
  if (recipientUuid) await collaborationService.addNotification(recipientUuid, "ticket.closed", "Support ticket closed", updated.subject);
  await collaborationService.log(user.uuid, user.userName, "ticket.close", updated.id, "", ctx.ip);
  ctx.body = ticketView(updated);
});

router.post("/tickets/:id/reopen", permission({ level: ROLE.USER }), async (ctx) => {
  const user = currentUser(ctx);
  const ticket = collaborationService.tickets.get(String(ctx.params.id));
  if (!ticket) return ctx.throw(404, "Ticket not found");
  if (ticket.creatorUuid !== user.uuid) ctx.throw(403, "Only the ticket creator can reopen it");
  const updated = await collaborationService.reopenTicket(ticket.id);
  if (updated.assigneeUuid) await collaborationService.addNotification(updated.assigneeUuid, "ticket.reopened", "Support ticket reopened", updated.subject);
  await collaborationService.log(user.uuid, user.userName, "ticket.reopen", updated.id, "", ctx.ip);
  ctx.body = ticketView(updated);
});

router.get("/notifications", permission({ level: ROLE.USER }), async (ctx) => {
  const userUuid = getUserUuid(ctx);
  ctx.body = Array.from(collaborationService.notifications.values()).filter((item) => item.userUuid === userUuid).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
});

router.post("/notifications/:id/read", permission({ level: ROLE.USER }), async (ctx) => {
  ctx.body = await collaborationService.markNotificationRead(String(ctx.params.id), getUserUuid(ctx));
});

router.get("/audit", permission({ level: ROLE.ADMIN }), async (ctx) => {
  const user = currentUser(ctx);
  if (!collaborationService.userHasStaffPermission(user, "audit.view")) ctx.throw(403, "Audit permission is required");
  ctx.body = Array.from(collaborationService.audits.values()).sort((a, b) => b.createdAt - a.createdAt).slice(0, Math.min(500, Math.max(1, Number(ctx.query.limit) || 100)));
});

export default router;

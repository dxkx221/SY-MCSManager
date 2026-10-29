import { v4 } from "uuid";
import Storage from "../common/storage/sys_storage";
import {
  CollaborationApproval,
  CollaborationAudit,
  CollaborationInvite,
  CollaborationNotification,
  InstanceMember,
  StaffRole,
  SupportTicket
} from "../entity/collaboration";
import { User } from "../entity/user";

export const STAFF_PERMISSION_CATALOG = [
  "dashboard.view",
  "users.view",
  "users.manage",
  "instances.view",
  "instances.operate",
  "instances.files",
  "instances.configure",
  "instances.members",
  "nodes.view",
  "nodes.manage",
  "redeem.view",
  "redeem.manage",
  "plans.manage",
  "tickets.manage", "tickets.review",
  "social.moderate",
  "approvals.review",
  "audit.view",
  "settings.manage"
] as const;

export const INSTANCE_PERMISSION_CATALOG = [
  "instance.view",
  "instance.start",
  "instance.stop",
  "instance.restart",
  "instance.kill",
  "instance.command",
  "instance.files.view",
  "instance.files.edit",
  "instance.config",
  "instance.mods",
  "instance.schedule",
  "instance.backup",
  "instance.members"
] as const;

export const INSTANCE_ROLE_PERMISSIONS: Record<string, string[]> = {
  owner: [...INSTANCE_PERMISSION_CATALOG],
  manager: [...INSTANCE_PERMISSION_CATALOG].filter((item) => item !== "instance.members"),
  operator: ["instance.view", "instance.start", "instance.stop", "instance.restart", "instance.command"],
  developer: [
    "instance.view",
    "instance.start",
    "instance.stop",
    "instance.restart",
    "instance.command",
    "instance.files.view",
    "instance.files.edit",
    "instance.config",
    "instance.mods"
  ],
  support: [
    "instance.view",
    "instance.start",
    "instance.stop",
    "instance.restart",
    "instance.command",
    "instance.files.view",
    "instance.files.edit",
    "instance.config"
  ],
  viewer: ["instance.view"]
};

type EntityCtor<T> = new () => T;

class CollaborationService {
  readonly roles = new Map<string, StaffRole>();
  readonly members = new Map<string, InstanceMember>();
  readonly invites = new Map<string, CollaborationInvite>();
  readonly approvals = new Map<string, CollaborationApproval>();
  readonly tickets = new Map<string, SupportTicket>();
  readonly notifications = new Map<string, CollaborationNotification>();
  readonly audits = new Map<string, CollaborationAudit>();

  private id() {
    return v4().replace(/-/g, "");
  }

  private async load<T extends { id: string }>(category: string, ctor: EntityCtor<T>, map: Map<string, T>) {
    map.clear();
    for (const id of await Storage.getStorage().list(category)) {
      const item = (await Storage.getStorage().load(category, ctor, id)) as T;
      if (item) map.set(id, item);
    }
  }

  async initialize() {
    await Promise.all([
      this.load("StaffRole", StaffRole, this.roles),
      this.load("InstanceMember", InstanceMember, this.members),
      this.load("CollaborationInvite", CollaborationInvite, this.invites),
      this.load("CollaborationApproval", CollaborationApproval, this.approvals),
      this.load("SupportTicket", SupportTicket, this.tickets),
      this.load("CollaborationNotification", CollaborationNotification, this.notifications),
      this.load("CollaborationAudit", CollaborationAudit, this.audits)
    ]);
    await this.normalizeExpiredAccess();
    await this.ensureBuiltInRoles();
  }

  private async normalizeExpiredAccess() {
    const now = Date.now();
    const writes: Promise<unknown>[] = [];
    for (const invite of this.invites.values()) {
      if (invite.status === "pending" && invite.expiresAt && invite.expiresAt <= now) {
        invite.status = "cancelled";
        invite.handledAt = now;
        writes.push(Storage.getStorage().store("CollaborationInvite", invite.id, invite));
      }
    }
    for (const member of this.members.values()) {
      if (member.active && member.expiresAt && member.expiresAt <= now) {
        member.active = false;
        member.updatedAt = now;
        writes.push(Storage.getStorage().store("InstanceMember", member.id, member));
      }
    }
    await Promise.all(writes);
  }

  private async ensureBuiltInRoles() {
    const presets = [
      { id: "operations", name: "Operations", description: "Users, plans and redeem codes", permissions: ["dashboard.view", "users.view", "users.manage", "redeem.view", "redeem.manage", "plans.manage", "tickets.manage", "tickets.review"] },
      { id: "technical", name: "Technical administrator", description: "Nodes and instances", permissions: ["dashboard.view", "instances.view", "instances.operate", "instances.files", "instances.configure", "instances.members", "nodes.view", "nodes.manage", "tickets.manage", "tickets.review"] },
      { id: "support", name: "Support", description: "Customer service and temporary support", permissions: ["dashboard.view", "users.view", "instances.view", "instances.operate", "tickets.manage", "tickets.review"] },
      { id: "auditor", name: "Auditor", description: "Read-only audit access", permissions: ["dashboard.view", "users.view", "instances.view", "nodes.view", "redeem.view", "audit.view"] },
      { id: "social-moderator", name: "Social moderator", description: "Review retained social messages", permissions: ["dashboard.view", "social.moderate"] }
    ];
    for (const preset of presets) {
      const existing = this.roles.get(preset.id);
      if (!existing) {
        const role = Object.assign(new StaffRole(), preset, { builtIn: true, createdAt: Date.now(), updatedAt: Date.now() });
        this.roles.set(role.id, role);
        await Storage.getStorage().store("StaffRole", role.id, role);
        continue;
      }
      if (!existing.builtIn) continue;
      const merged = Array.from(new Set([...existing.permissions, ...preset.permissions]));
      if (merged.length !== existing.permissions.length) {
        existing.permissions = merged;
        existing.updatedAt = Date.now();
        await Storage.getStorage().store("StaffRole", existing.id, existing);
      }
    }
  }

  normalizePermissions(value: unknown, catalog: readonly string[]) {
    if (!Array.isArray(value)) return [];
    const allowed = new Set(catalog);
    return Array.from(new Set(value.filter((item): item is string => typeof item === "string" && allowed.has(item))));
  }

  normalizeInstanceRole(role: unknown) {
    const value = String(role || "viewer").trim().toLowerCase();
    if (value === "admin" || value === "administrator") return "manager";
    return value;
  }

  userHasStaffPermission(user: User | undefined | null, permission: string) {
    if (!user) return false;
    if (user.permission >= 10 && !user.staffRoleId) return true;
    if (!user.staffRoleId) return false;
    const role = this.roles.get(user.staffRoleId);
    const permissions = new Set([...(role?.permissions || []), ...(user.staffPermissions || [])]);
    return permissions.has(permission);
  }

  getEffectiveStaffPermissions(user: User | undefined | null) {
    if (!user?.staffRoleId) return user?.staffPermissions || [];
    const role = this.roles.get(user.staffRoleId);
    return Array.from(new Set([...(role?.permissions || []), ...(user.staffPermissions || [])]));
  }

  getInstanceMember(userUuid: string, daemonId: string, instanceUuid: string) {
    const now = Date.now();
    return Array.from(this.members.values()).find(
      (item) => item.memberUuid === userUuid && item.daemonId === daemonId && item.instanceUuid === instanceUuid && item.active && (!item.expiresAt || item.expiresAt > now)
    );
  }

  hasInstanceAccess(userUuid: string, daemonId: string, instanceUuid: string, permission = "instance.view") {
    const member = this.getInstanceMember(userUuid, daemonId, instanceUuid);
    return Boolean(member?.permissions.includes(permission) || member?.permissions.includes("*"));
  }

  async saveRole(input: Partial<StaffRole>, id?: string) {
    const role = id ? this.roles.get(id) : new StaffRole();
    if (!role) throw new Error("Role not found");
    if (!role.id) role.id = this.id();
    role.name = String(input.name || role.name).trim().slice(0, 60);
    role.description = String(input.description || role.description).trim().slice(0, 240);
    role.permissions = this.normalizePermissions(input.permissions, STAFF_PERMISSION_CATALOG);
    role.createdAt ||= Date.now();
    role.updatedAt = Date.now();
    this.roles.set(role.id, role);
    await Storage.getStorage().store("StaffRole", role.id, role);
    return role;
  }

  async deleteRole(id: string) {
    const role = this.roles.get(id);
    if (!role) throw new Error("Role not found");
    if (role.builtIn) throw new Error("Built-in roles cannot be deleted");
    this.roles.delete(id);
    await Storage.getStorage().delete("StaffRole", id);
  }

  listInstanceMembers(ownerUuid: string, daemonId?: string, instanceUuid?: string) {
    return Array.from(this.members.values())
      .filter((item) => item.ownerUuid === ownerUuid)
      .filter((item) => !item.sourceTicketId)
      .filter((item) => !daemonId || item.daemonId === daemonId)
      .filter((item) => !instanceUuid || item.instanceUuid === instanceUuid)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async updateMember(id: string, input: Partial<InstanceMember>) {
    const member = this.members.get(id);
    if (!member) throw new Error("Member not found");
    if (member.sourceTicketId) throw new Error("Ticket support access must be managed from the ticket");
    if (input.role != null) {
      const role = this.normalizeInstanceRole(input.role);
      if (!INSTANCE_ROLE_PERMISSIONS[role] || role === "owner") throw new Error("Invalid collaboration role");
      member.role = role;
      if (input.permissions == null) member.permissions = [...INSTANCE_ROLE_PERMISSIONS[role]];
    }
    if (input.permissions != null) member.permissions = this.normalizePermissions(input.permissions, INSTANCE_PERMISSION_CATALOG);
    if (!member.permissions.length) member.permissions = INSTANCE_ROLE_PERMISSIONS[member.role] || INSTANCE_ROLE_PERMISSIONS.viewer;
    if (input.expiresAt != null) member.expiresAt = Math.max(0, Number(input.expiresAt) || 0);
    if (input.active != null) member.active = Boolean(input.active);
    member.updatedAt = Date.now();
    await Storage.getStorage().store("InstanceMember", member.id, member);
    return member;
  }

  async deleteMember(id: string) {
    if (!this.members.has(id)) throw new Error("Member not found");
    this.members.delete(id);
    await Storage.getStorage().delete("InstanceMember", id);
  }

  async grantTicketAccess(ticket: SupportTicket) {
    if (!ticket.assigneeUuid || !ticket.daemonId || !ticket.instanceUuid || !ticket.temporaryAccessUntil) {
      return null;
    }
    const existing = Array.from(this.members.values()).find(
      (item) => item.sourceTicketId === ticket.id
    );
    const member = existing || new InstanceMember();
    member.id ||= this.id();
    member.ownerUuid = ticket.creatorUuid;
    member.memberUuid = ticket.assigneeUuid;
    member.daemonId = ticket.daemonId;
    member.instanceUuid = ticket.instanceUuid;
    member.role = "support";
    member.permissions = [
      "instance.view",
      "instance.start",
      "instance.stop",
      "instance.restart",
      "instance.command",
      "instance.files.view",
      "instance.files.edit",
      "instance.config"
    ];
    member.expiresAt = ticket.temporaryAccessUntil;
    member.active = ticket.status !== "closed" && ticket.temporaryAccessUntil > Date.now();
    member.sourceTicketId = ticket.id;
    member.createdAt ||= Date.now();
    member.updatedAt = Date.now();
    this.members.set(member.id, member);
    await Storage.getStorage().store("InstanceMember", member.id, member);
    return member;
  }

  async createInvite(input: Partial<CollaborationInvite>) {
    if (!input.ownerUuid || !input.targetUuid || !input.daemonId || !input.instanceUuid) {
      throw new Error("Invite target and instance are required");
    }
    const role = this.normalizeInstanceRole(input.role);
    if (!INSTANCE_ROLE_PERMISSIONS[role] || role === "owner") throw new Error("Invalid collaboration role");
    const existingMember = Array.from(this.members.values()).find(
      (item) => item.memberUuid === input.targetUuid && item.daemonId === input.daemonId && item.instanceUuid === input.instanceUuid
    );
    if (existingMember?.active && (!existingMember.expiresAt || existingMember.expiresAt > Date.now())) {
      throw new Error("User already has access to this instance");
    }
    const pendingInvite = Array.from(this.invites.values()).find(
      (item) => item.targetUuid === input.targetUuid && item.daemonId === input.daemonId && item.instanceUuid === input.instanceUuid && item.status === "pending" && (!item.expiresAt || item.expiresAt > Date.now())
    );
    if (pendingInvite) throw new Error("A pending invitation already exists");
    const invite = Object.assign(new CollaborationInvite(), input, {
      id: this.id(),
      token: this.id(),
      permissions: this.normalizePermissions(input.permissions, INSTANCE_PERMISSION_CATALOG),
      role,
      status: "pending",
      createdAt: Date.now()
    });
    if (!invite.permissions.length) invite.permissions = INSTANCE_ROLE_PERMISSIONS[invite.role] || INSTANCE_ROLE_PERMISSIONS.viewer;
    this.invites.set(invite.id, invite);
    await Storage.getStorage().store("CollaborationInvite", invite.id, invite);
    return invite;
  }

  async acceptInvite(invite: CollaborationInvite, memberUuid: string) {
    if (invite.status !== "pending" || (invite.expiresAt && invite.expiresAt <= Date.now())) throw new Error("Invite is no longer valid");
    const existing = Array.from(this.members.values()).find(
      (item) => item.memberUuid === memberUuid && item.daemonId === invite.daemonId && item.instanceUuid === invite.instanceUuid
    );
    const member = existing || new InstanceMember();
    member.id ||= this.id();
    member.ownerUuid = invite.ownerUuid;
    member.memberUuid = memberUuid;
    member.daemonId = invite.daemonId;
    member.instanceUuid = invite.instanceUuid;
    member.role = invite.role;
    member.permissions = invite.permissions;
    member.expiresAt = invite.expiresAt;
    member.active = true;
    member.createdAt ||= Date.now();
    member.updatedAt = Date.now();
    this.members.set(member.id, member);
    invite.status = "approved";
    invite.handledAt = Date.now();
    await Promise.all([
      Storage.getStorage().store("InstanceMember", member.id, member),
      Storage.getStorage().store("CollaborationInvite", invite.id, invite)
    ]);
    return member;
  }

  async addNotification(userUuid: string, type: string, title: string, content: string) {
    const item = Object.assign(new CollaborationNotification(), { id: this.id(), userUuid, type, title: title.slice(0, 100), content: content.slice(0, 1000), createdAt: Date.now() });
    this.notifications.set(item.id, item);
    await Storage.getStorage().store("CollaborationNotification", item.id, item);
    return item;
  }

  async createApproval(input: Partial<CollaborationApproval>) {
    const item = Object.assign(new CollaborationApproval(), input, { id: this.id(), status: "pending", createdAt: Date.now() });
    this.approvals.set(item.id, item);
    await Storage.getStorage().store("CollaborationApproval", item.id, item);
    return item;
  }

  async handleApproval(id: string, reviewerUuid: string, approved: boolean) {
    const item = this.approvals.get(id);
    if (!item) throw new Error("Approval not found");
    if (item.status !== "pending") throw new Error("Approval has already been handled");
    item.reviewerUuid = reviewerUuid;
    item.status = approved ? "approved" : "rejected";
    item.handledAt = Date.now();
    await Storage.getStorage().store("CollaborationApproval", item.id, item);
    return item;
  }

  async createTicket(input: Partial<SupportTicket>) {
    const item = Object.assign(new SupportTicket(), input, { id: this.id(), status: "open", createdAt: Date.now(), updatedAt: Date.now() });
    item.subject = String(item.subject).trim().slice(0, 120);
    item.content = String(item.content).trim().slice(0, 5000);
    if (!item.subject || !item.content) throw new Error("Ticket subject and details are required");
    item.messages = [];
    this.tickets.set(item.id, item);
    await Storage.getStorage().store("SupportTicket", item.id, item);
    return item;
  }

  async updateTicket(id: string, input: Partial<SupportTicket>) {
    const item = this.tickets.get(id);
    if (!item) throw new Error("Ticket not found");
    this.assertTicketApprovedForHandling(item);
    if (input.assigneeUuid != null) item.assigneeUuid = String(input.assigneeUuid);
    if (input.status != null) item.status = String(input.status);
    if (input.temporaryAccessUntil != null) item.temporaryAccessUntil = Math.max(0, Number(input.temporaryAccessUntil) || 0);
    item.updatedAt = Date.now();
    await Storage.getStorage().store("SupportTicket", item.id, item);
    await this.grantTicketAccess(item);
    return item;
  }

  async claimTicket(id: string, assigneeUuid: string) {
    const item = this.tickets.get(id);
    if (!item) throw new Error("Ticket not found");
    if (item.status === "closed") throw new Error("Closed tickets cannot be claimed");
    this.assertTicketApprovedForHandling(item);
    if (item.assigneeUuid && item.assigneeUuid !== assigneeUuid) throw new Error("Ticket has already been assigned");
    item.assigneeUuid = assigneeUuid;
    item.status = "processing";
    item.updatedAt = Date.now();
    await Storage.getStorage().store("SupportTicket", item.id, item);
    return item;
  }

  async replyTicket(id: string, author: User, content: string, staff: boolean) {
    const item = this.tickets.get(id);
    if (!item) throw new Error("Ticket not found");
    if (item.status === "closed") throw new Error("Closed tickets cannot receive replies");
    this.assertTicketApprovedForHandling(item);
    const text = String(content || "").trim().slice(0, 5000);
    if (!text) throw new Error("Reply content is required");
    item.messages ||= [];
    item.messages.push({
      id: this.id(),
      authorUuid: author.uuid,
      authorName: author.userName,
      authorType: staff ? "staff" : "user",
      content: text,
      createdAt: Date.now()
    });
    if (item.messages.length > 200) item.messages = item.messages.slice(-200);
    item.status = staff ? "waiting_user" : item.assigneeUuid ? "processing" : "open";
    item.updatedAt = Date.now();
    await Storage.getStorage().store("SupportTicket", item.id, item);
    return item;
  }

  async closeTicket(id: string) {
    const item = this.tickets.get(id);
    if (!item) throw new Error("Ticket not found");
    item.status = "closed";
    item.closedAt = Date.now();
    item.updatedAt = item.closedAt;
    await Storage.getStorage().store("SupportTicket", item.id, item);
    await this.grantTicketAccess(item);
    item.temporaryAccessUntil = 0;
    await Storage.getStorage().store("SupportTicket", item.id, item);
    return item;
  }

  async reopenTicket(id: string) {
    const item = this.tickets.get(id);
    if (!item) throw new Error("Ticket not found");
    if (item.status !== "closed") throw new Error("Only closed tickets can be reopened");
    this.assertTicketApprovedForHandling(item);
    item.status = item.assigneeUuid ? "processing" : "open";
    item.closedAt = 0;
    item.updatedAt = Date.now();
    await Storage.getStorage().store("SupportTicket", item.id, item);
    await this.grantTicketAccess(item);
    return item;
  }

  async reviewTicket(id: string, reviewerUuid: string, approved: boolean) {
    const item = this.tickets.get(id);
    if (!item) throw new Error("Ticket not found");
    if (item.reviewStatus === "approved" || item.reviewStatus === "rejected") throw new Error("Ticket has already been reviewed");
    item.reviewStatus = approved ? "approved" : "rejected";
    item.reviewedByUuid = reviewerUuid;
    item.reviewedAt = Date.now();
    item.updatedAt = Date.now();
    if (!approved) {
      item.status = "closed";
      item.closedAt = item.updatedAt;
      item.assigneeUuid = "";
      item.temporaryAccessUntil = 0;
    } else if (item.status === "closed") {
      item.status = "open";
      item.closedAt = 0;
    }
    await Storage.getStorage().store("SupportTicket", item.id, item);
    return item;
  }

  private assertTicketApprovedForHandling(item: SupportTicket) {
    const isLegacyTicket = item.validityScore === 0 && !item.validityNote && !item.reviewedByUuid;
    if (!isLegacyTicket && item.reviewStatus !== "approved") throw new Error("Ticket has not been approved for handling");
  }

  async markNotificationRead(id: string, userUuid: string) {
    const item = this.notifications.get(id);
    if (!item || item.userUuid !== userUuid) throw new Error("Notification not found");
    item.read = true;
    await Storage.getStorage().store("CollaborationNotification", item.id, item);
    return item;
  }

  async log(actorUuid: string, actorName: string, action: string, target: string, detail: string, ip = "") {
    const item = Object.assign(new CollaborationAudit(), { id: this.id(), actorUuid, actorName, action, target, detail: detail.slice(0, 2000), ip, createdAt: Date.now() });
    this.audits.set(item.id, item);
    await Storage.getStorage().store("CollaborationAudit", item.id, item);
    const oldest = Array.from(this.audits.values()).sort((a, b) => b.createdAt - a.createdAt).slice(2000);
    for (const record of oldest) {
      this.audits.delete(record.id);
      await Storage.getStorage().delete("CollaborationAudit", record.id);
    }
  }
}

export default new CollaborationService();

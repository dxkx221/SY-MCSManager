import { v4 } from "uuid";
import Storage from "../common/storage/sys_storage";
import { CollaborationInvite, CollaborationNotification, InstanceMember } from "../entity/collaboration";

/**
 * 实例协作权限目录。
 * 覆盖成员在单个实例上能做的全部动作：查看、启停、终端命令、
 * 文件浏览 / 上传 / 编辑、配置与模组、计划任务、备份、成员管理。
 */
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

/**
 * 只保留两个内置预设：
 * - full   全部权限（含上传文件、终端命令、配置、备份、成员管理）
 * - viewer 观察者（只能看，不能操作）
 * 其它角色标识一律按“自定义”处理，权限完全由成员自身的 permissions 决定。
 */
export const INSTANCE_ROLE_PERMISSIONS: Record<string, string[]> = {
  full: [...INSTANCE_PERMISSION_CATALOG],
  viewer: ["instance.view"]
};

/** 前端角色下拉用的预设列表。 */
export const INSTANCE_ROLE_PRESETS = [
  { id: "full", label: "全部权限" },
  { id: "viewer", label: "观察者" },
  { id: "custom", label: "自定义" }
];

type EntityCtor<T> = new () => T;

class CollaborationService {
  readonly members = new Map<string, InstanceMember>();
  readonly invites = new Map<string, CollaborationInvite>();
  readonly notifications = new Map<string, CollaborationNotification>();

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
      this.load("InstanceMember", InstanceMember, this.members),
      this.load("CollaborationInvite", CollaborationInvite, this.invites),
      this.load("CollaborationNotification", CollaborationNotification, this.notifications)
    ]);
    await this.normalizeExpiredAccess();
    await this.normalizeMemberRoles();
  }

  /** 过期邀请标记为取消，过期成员自动失活。 */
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

  /**
   * 历史角色名收敛到 full / viewer：
   * 老的 manager / operator / developer / support 统一按“全部权限”处理，
   * 但不动它们已有的 permissions，避免静默扩权。
   */
  private async normalizeMemberRoles() {
    const writes: Promise<unknown>[] = [];
    for (const member of this.members.values()) {
      let changed = false;
      const role = this.normalizeInstanceRole(member.role);
      if (role !== member.role) {
        member.role = role;
        changed = true;
      }
      const permissions = this.normalizePermissions(member.permissions, INSTANCE_PERMISSION_CATALOG);
      if (!permissions.length) {
        member.permissions = [...(INSTANCE_ROLE_PERMISSIONS[member.role] || INSTANCE_ROLE_PERMISSIONS.viewer)];
        changed = true;
      } else if (permissions.length !== member.permissions.length) {
        member.permissions = permissions;
        changed = true;
      }
      if (changed) {
        member.updatedAt = Date.now();
        writes.push(Storage.getStorage().store("InstanceMember", member.id, member));
      }
    }
    await Promise.all(writes);
  }

  normalizePermissions(value: unknown, catalog: readonly string[]) {
    if (!Array.isArray(value)) return [];
    const allowed = new Set(catalog);
    return Array.from(new Set(value.filter((item): item is string => typeof item === "string" && allowed.has(item))));
  }

  /**
   * 角色归一化：只认 full / viewer 两个预设，其它一律视为自定义角色标识。
   */
  normalizeInstanceRole(role: unknown) {
    const value = String(role ?? "").trim().toLowerCase();
    if (!value) return "viewer";
    if (["owner", "manager", "admin", "administrator", "operator", "developer", "support", "full"].includes(value)) return "full";
    if (["viewer", "guest", "readonly", "read-only", "observe", "observer"].includes(value)) return "viewer";
    return value.slice(0, 40);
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

  listInstanceMembers(ownerUuid: string, daemonId?: string, instanceUuid?: string) {
    return Array.from(this.members.values())
      .filter((item) => item.ownerUuid === ownerUuid)
      .filter((item) => !daemonId || item.daemonId === daemonId)
      .filter((item) => !instanceUuid || item.instanceUuid === instanceUuid)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async updateMember(id: string, input: Partial<InstanceMember>) {
    const member = this.members.get(id);
    if (!member) throw new Error("Member not found");
    if (input.role != null) {
      const role = this.normalizeInstanceRole(input.role);
      member.role = role;
      // 显式切换角色且未单独指定权限时，套用预设权限
      if (input.permissions == null && INSTANCE_ROLE_PERMISSIONS[role]) {
        member.permissions = [...INSTANCE_ROLE_PERMISSIONS[role]];
      }
    }
    if (input.permissions != null) {
      member.permissions = this.normalizePermissions(input.permissions, INSTANCE_PERMISSION_CATALOG);
    }
    if (!member.permissions?.length) {
      member.permissions = [...(INSTANCE_ROLE_PERMISSIONS[member.role] || INSTANCE_ROLE_PERMISSIONS.viewer)];
    }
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

  async createInvite(input: Partial<CollaborationInvite>) {
    if (!input.ownerUuid || !input.targetUuid || !input.daemonId || !input.instanceUuid) {
      throw new Error("Invite target and instance are required");
    }
    const role = this.normalizeInstanceRole(input.role);
    const existingMember = Array.from(this.members.values()).find(
      (item) => item.memberUuid === input.targetUuid && item.daemonId === input.daemonId && item.instanceUuid === input.instanceUuid
    );
    if (existingMember?.active && (!existingMember.expiresAt || existingMember.expiresAt > Date.now())) {
      throw new Error("User already has access to this instance");
    }
    const pendingInvite = Array.from(this.invites.values()).find(
      (item) => item.targetUuid === input.targetUuid && item.daemonId === input.daemonId && item.instanceUuid === input.instanceUuid && item.status === "pending" && (!item.expiresAt || item.expiresAt > Date.now())
    );
    // 已有待处理邀请时不要再抛 500 把发起者卡死。
    //
    // 为什么必须改：expiresAt 默认为 0（永不过期），normalizeExpiredAccess()
    // 只清理 expiresAt <= now 的记录，0 永远清不掉；而前端没有「撤销/取消」
    // 已发出邀请的入口，只有被邀请人能 accept/reject。于是只要对方没及时
    // 处理，这个「用户 + 节点 + 实例」组合就永久无法再次邀请，发起者每次点
    // 发送都收到 500，通知也不会重发（被邀请人以为没收到）。
    //
    // 改为「重新发送」：刷新原邀请的角色、权限、有效期、时间与 token，沿用
    // 同一个 id/target，路由随后会再写一条通知，保证对方一定能收到。
    if (pendingInvite) {
      const permissions = this.normalizePermissions(input.permissions, INSTANCE_PERMISSION_CATALOG);
      pendingInvite.ownerUuid = input.ownerUuid || pendingInvite.ownerUuid;
      pendingInvite.role = role;
      pendingInvite.permissions = permissions.length
        ? permissions
        : [...(INSTANCE_ROLE_PERMISSIONS[role] || INSTANCE_ROLE_PERMISSIONS.viewer)];
      pendingInvite.expiresAt = Math.max(0, Number(input.expiresAt) || 0);
      pendingInvite.createdAt = Date.now();
      pendingInvite.handledAt = 0;
      pendingInvite.token = this.id();
      pendingInvite.status = "pending";
      await Storage.getStorage().store("CollaborationInvite", pendingInvite.id, pendingInvite);
      return pendingInvite;
    }
    const invite = Object.assign(new CollaborationInvite(), input, {
      id: this.id(),
      token: this.id(),
      permissions: this.normalizePermissions(input.permissions, INSTANCE_PERMISSION_CATALOG),
      role,
      status: "pending",
      createdAt: Date.now()
    });
    if (!invite.permissions.length) invite.permissions = [...(INSTANCE_ROLE_PERMISSIONS[invite.role] || INSTANCE_ROLE_PERMISSIONS.viewer)];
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
    member.role = this.normalizeInstanceRole(invite.role);
    member.permissions = this.normalizePermissions(invite.permissions, INSTANCE_PERMISSION_CATALOG);
    if (!member.permissions.length) {
      member.permissions = [...(INSTANCE_ROLE_PERMISSIONS[member.role] || INSTANCE_ROLE_PERMISSIONS.viewer)];
    }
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

  async markNotificationRead(id: string, userUuid: string) {
    const item = this.notifications.get(id);
    if (!item || item.userUuid !== userUuid) throw new Error("Notification not found");
    item.read = true;
    await Storage.getStorage().store("CollaborationNotification", item.id, item);
    return item;
  }
}

export default new CollaborationService();

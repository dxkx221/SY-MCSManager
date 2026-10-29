export type CollaborationStatus = "pending" | "approved" | "rejected" | "cancelled";

/**
 * 实例协作成员：把某个实例的若干权限授予另一个用户。
 * role 只用于展示与预设套用，真正生效的是 permissions。
 */
export class InstanceMember {
  id = "";
  ownerUuid = "";
  memberUuid = "";
  daemonId = "";
  instanceUuid = "";
  role = "viewer";
  permissions: string[] = [];
  expiresAt = 0;
  active = true;
  createdAt = 0;
  updatedAt = 0;
}

export class CollaborationInvite {
  id = "";
  token = "";
  ownerUuid = "";
  targetUuid = "";
  targetUserName = "";
  daemonId = "";
  instanceUuid = "";
  role = "viewer";
  permissions: string[] = [];
  expiresAt = 0;
  status: CollaborationStatus = "pending";
  createdAt = 0;
  handledAt = 0;
}

export class CollaborationNotification {
  id = "";
  userUuid = "";
  type = "";
  title = "";
  content = "";
  read = false;
  createdAt = 0;
}

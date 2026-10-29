import { useDefineApi } from "@/stores/useDefineApi";

export interface InstanceMemberItem {
  id: string;
  ownerUuid: string;
  memberUuid: string;
  daemonId: string;
  instanceUuid: string;
  role: string;
  permissions: string[];
  expiresAt: number;
  active: boolean;
  memberName?: string;
  ownerName?: string;
  instanceName?: string;
}

export interface CollaborationInviteItem extends InstanceMemberItem {
  targetUuid: string;
  targetUserName: string;
  ownerName?: string;
  status: string;
  createdAt: number;
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  content: string;
  read: boolean;
  createdAt: number;
}

export interface RolePresetItem {
  id: string;
  label: string;
}

/** 实例协作的权限目录与角色预设（全部权限 / 观察者 / 自定义）。 */
export const getCollaborationCatalog = useDefineApi<
  any,
  {
    instancePermissions: string[];
    instanceRoles: Record<string, string[]>;
    rolePresets: RolePresetItem[];
  }
>({ url: "/api/collaboration/catalog" });

export const listInstanceMembers = useDefineApi<any, { owned: InstanceMemberItem[]; shared: InstanceMemberItem[] }>({
  url: "/api/collaboration/members"
});
export const listCollaborationInvites = useDefineApi<any, CollaborationInviteItem[]>({ url: "/api/collaboration/invites" });
export const createCollaborationInvite = useDefineApi<any, CollaborationInviteItem>({ url: "/api/collaboration/invites", method: "POST" });
export const handleCollaborationInvite = (id: string) => useDefineApi<any, InstanceMemberItem>({ url: `/api/collaboration/invites/${id}/handle`, method: "POST" });
export const updateInstanceMember = (id: string) => useDefineApi<any, InstanceMemberItem>({ url: `/api/collaboration/members/${id}`, method: "PUT" });
export const deleteInstanceMember = (id: string) => useDefineApi<any, boolean>({ url: `/api/collaboration/members/${id}`, method: "DELETE" });

export const listCollaborationNotifications = useDefineApi<any, NotificationItem[]>({ url: "/api/collaboration/notifications" });
export const readCollaborationNotification = (id: string) => useDefineApi<any, NotificationItem>({ url: `/api/collaboration/notifications/${id}/read`, method: "POST" });

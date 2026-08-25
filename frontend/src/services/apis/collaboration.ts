import { useDefineApi } from "@/stores/useDefineApi";

export interface StaffRoleItem {
  id: string;
  name: string;
  description: string;
  permissions: string[];
  builtIn: boolean;
  createdAt: number;
  updatedAt: number;
}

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
  sourceTicketId?: string;
}

export interface CollaborationInviteItem extends InstanceMemberItem {
  targetUuid: string;
  targetUserName: string;
  ownerName?: string;
  status: string;
  createdAt: number;
}

export interface ApprovalItem {
  id: string;
  requesterUuid: string;
  reviewerUuid: string;
  type: string;
  target: string;
  reason: string;
  status: string;
  createdAt: number;
}

export interface TicketItem {
  id: string;
  creatorUuid: string;
  assigneeUuid: string;
  daemonId: string;
  instanceUuid: string;
  subject: string;
  content: string;
  status: string;
  reviewStatus: string;
  validityScore: number;
  validityNote: string;
  reviewedByUuid: string;
  reviewedByName: string;
  reviewedAt: number;
  creatorName: string;
  assigneeName: string;
  temporaryAccessUntil: number;
  messages: Array<{
    id: string;
    authorUuid: string;
    authorName: string;
    authorType: "user" | "staff";
    content: string;
    createdAt: number;
  }>;
  closedAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  content: string;
  read: boolean;
  createdAt: number;
}

export interface AuditItem {
  id: string;
  actorName: string;
  action: string;
  target: string;
  detail: string;
  ip: string;
  createdAt: number;
}

export const getCollaborationCatalog = useDefineApi<any, {
  staffPermissions: string[];
  instancePermissions: string[];
  instanceRoles: Record<string, string[]>;
}>({ url: "/api/collaboration/catalog" });

export const listStaffRoles = useDefineApi<any, StaffRoleItem[]>({ url: "/api/collaboration/roles" });
export const createStaffRole = useDefineApi<any, StaffRoleItem>({ url: "/api/collaboration/roles", method: "POST" });
export const updateStaffRole = (id: string) => useDefineApi<any, StaffRoleItem>({ url: `/api/collaboration/roles/${id}`, method: "PUT" });
export const deleteStaffRole = (id: string) => useDefineApi<any, boolean>({ url: `/api/collaboration/roles/${id}`, method: "DELETE" });
export const updateStaffAccount = (uuid: string) => useDefineApi<any, boolean>({ url: `/api/collaboration/staff/${uuid}`, method: "PUT" });

export const listInstanceMembers = useDefineApi<any, { owned: InstanceMemberItem[]; shared: InstanceMemberItem[] }>({ url: "/api/collaboration/members" });
export const listCollaborationInvites = useDefineApi<any, CollaborationInviteItem[]>({ url: "/api/collaboration/invites" });
export const createCollaborationInvite = useDefineApi<any, CollaborationInviteItem>({ url: "/api/collaboration/invites", method: "POST" });
export const handleCollaborationInvite = (id: string) => useDefineApi<any, InstanceMemberItem>({ url: `/api/collaboration/invites/${id}/handle`, method: "POST" });
export const updateInstanceMember = (id: string) => useDefineApi<any, InstanceMemberItem>({ url: `/api/collaboration/members/${id}`, method: "PUT" });
export const deleteInstanceMember = (id: string) => useDefineApi<any, boolean>({ url: `/api/collaboration/members/${id}`, method: "DELETE" });

export const listCollaborationApprovals = useDefineApi<any, ApprovalItem[]>({ url: "/api/collaboration/approvals" });
export const createCollaborationApproval = useDefineApi<any, ApprovalItem>({ url: "/api/collaboration/approvals", method: "POST" });
export const handleCollaborationApproval = (id: string) => useDefineApi<any, ApprovalItem>({ url: `/api/collaboration/approvals/${id}/handle`, method: "POST" });

export const listSupportTickets = useDefineApi<any, TicketItem[]>({ url: "/api/collaboration/tickets" });
export const createSupportTicket = useDefineApi<any, TicketItem>({ url: "/api/collaboration/tickets", method: "POST" });
export const updateSupportTicket = (id: string) => useDefineApi<any, TicketItem>({ url: `/api/collaboration/tickets/${id}`, method: "PUT" });
export const claimSupportTicket = (id: string) => useDefineApi<any, TicketItem>({ url: `/api/collaboration/tickets/${id}/claim`, method: "POST" });
export const replySupportTicket = (id: string) => useDefineApi<any, TicketItem>({ url: `/api/collaboration/tickets/${id}/reply`, method: "POST" });
export const closeSupportTicket = (id: string) => useDefineApi<any, TicketItem>({ url: `/api/collaboration/tickets/${id}/close`, method: "POST" });
export const reopenSupportTicket = (id: string) => useDefineApi<any, TicketItem>({ url: `/api/collaboration/tickets/${id}/reopen`, method: "POST" });
export const listMyTickets = useDefineApi<any, TicketItem[]>({ url: "/api/collaboration/tickets/mine" });
export const listReviewTickets = useDefineApi<any, TicketItem[]>({ url: "/api/collaboration/tickets/review-queue" });
export const reviewSupportTicket = (id: string) => useDefineApi<any, TicketItem>({ url: `/api/collaboration/tickets/${id}/review`, method: "POST" });

export const listCollaborationNotifications = useDefineApi<any, NotificationItem[]>({ url: "/api/collaboration/notifications" });
export const readCollaborationNotification = (id: string) => useDefineApi<any, NotificationItem>({ url: `/api/collaboration/notifications/${id}/read`, method: "POST" });
export const listCollaborationAudit = useDefineApi<any, AuditItem[]>({ url: "/api/collaboration/audit" });

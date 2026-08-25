import { useDefineApi } from "@/stores/useDefineApi";

export type SocialMessageKind = "public" | "private" | "group";
export type SocialFileTransferStatus = "offered" | "accepted" | "declined" | "cancelled" | "completed" | "failed";

export interface SocialFileTransfer {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  status: SocialFileTransferStatus;
  updatedAt: number;
  completedAt: number;
}

export interface SocialTransferSignal {
  id: string;
  transferId: string;
  senderUuid: string;
  recipientUuid: string;
  type: "accept" | "decline" | "cancel" | "offer" | "answer" | "ice" | "complete" | "error";
  payload: any;
  createdAt: number;
}

export interface SocialUser {
  uuid: string;
  userName: string;
}

export interface SocialMessage {
  id: string;
  kind: SocialMessageKind;
  conversationId: string;
  senderUuid: string;
  senderName: string;
  recipientUuid: string;
  recipientName: string;
  groupId: string;
  content: string;
  mediaUrls: string[];
  fileTransfer: SocialFileTransfer | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  recalledAt: number;
  recalledByUuid: string;
}

export interface SocialGroup {
  id: string;
  groupNumber: string;
  name: string;
  ownerUuid: string;
  administratorUuids: string[];
  memberUuids: string[];
  members: SocialUser[];
  suspendedAt: number;
  suspendedUntil: number;
  suspensionReason: string;
  suspendedByName: string;
  createdAt: number;
  updatedAt: number;
}

export interface SocialFriendRequest {
  id: string;
  requesterUuid: string;
  targetUuid: string;
  requester: SocialUser;
  target: SocialUser;
  message: string;
  status: "pending" | "accepted" | "rejected";
  createdAt: number;
  handledAt: number;
}

export interface SocialGroupJoinRequest {
  id: string;
  groupId: string;
  groupName: string;
  groupNumber: string;
  requesterUuid: string;
  requester: SocialUser;
  message: string;
  status: "pending" | "accepted" | "rejected";
  createdAt: number;
}

export interface SocialGroupSearchResult {
  id: string;
  groupNumber: string;
  name: string;
  memberCount: number;
  joined: boolean;
}

export interface SocialMoment {
  id: string;
  authorUuid: string;
  authorName: string;
  content: string;
  imageUrls: string[];
  replies: SocialMomentReply[];
  createdAt: number;
}

export interface SocialMomentReply {
  id: string;
  momentId: string;
  authorUuid: string;
  authorName: string;
  content: string;
  createdAt: number;
}

export interface SocialReport {
  id: string;
  reporterUuid: string;
  reporterName: string;
  targetType: "message" | "moment" | "user";
  targetId: string;
  targetUserUuid: string;
  targetUserName: string;
  category: string;
  details: string;
  evidence: string;
  status: "pending" | "reviewing" | "resolved" | "rejected";
  reviewerName: string;
  resolution: string;
  createdAt: number;
  handledAt: number;
  canModerateTarget?: boolean;
  moderationBlockedReason?: string;
}

export interface SocialBan {
  id: string;
  userUuid: string;
  userName: string;
  reason: string;
  reportId: string;
  expiresAt: number;
  active: boolean;
  operatorName: string;
  createdAt: number;
  liftedAt: number;
  canModerateTarget?: boolean;
  moderationBlockedReason?: string;
}

export interface SocialAppeal {
  id: string;
  banId: string;
  userUuid: string;
  userName: string;
  content: string;
  status: "pending" | "approved" | "rejected" | "closed";
  reviewerName: string;
  response: string;
  createdAt: number;
  handledAt: number;
  canModerateTarget?: boolean;
  moderationBlockedReason?: string;
}

export interface SocialWarning {
  id: string;
  type: string;
  title: string;
  content: string;
  read: boolean;
  createdAt: number;
}

export interface SocialModerationMessage extends SocialMessage {
  groupName: string;
  groupNumber: string;
  groupSuspended: boolean;
  canModerateTarget?: boolean;
  moderationBlockedReason?: string;
}

export interface SocialModerationConversation {
  id: string;
  kind: SocialMessageKind;
  participantUuids: string[];
  participants: SocialUser[];
  groupId: string;
  groupName: string;
  groupNumber: string;
  groupSuspended: boolean;
  memberCount: number;
  messageCount: number;
  updatedAt: number;
  title: string;
  subtitle: string;
}

export interface SocialBootstrap {
  currentUser: SocialUser;
  friends: SocialUser[];
  friendRequests: SocialFriendRequest[];
  groupJoinRequests: SocialGroupJoinRequest[];
  groups: SocialGroup[];
  moments: SocialMoment[];
  retention: { public: number; private: number; group: number };
  peerFileTransfer: { maxFileSize: number; privateOnly: boolean };
  recallWindow: number;
  activeBan: SocialBan | null;
  reports: SocialReport[];
  appeals: SocialAppeal[];
  warnings: SocialWarning[];
}

export const getSocialBootstrap = useDefineApi<any, SocialBootstrap>({ url: "/api/social/bootstrap" });
export const searchSocialUsers = useDefineApi<any, SocialUser[]>({ url: "/api/social/users" });
export const listSocialMessages = useDefineApi<any, SocialMessage[]>({ url: "/api/social/messages" });
export const syncSocialMessages = useDefineApi<any, SocialMessage[]>({ url: "/api/social/sync" });
export const sendSocialMessage = useDefineApi<any, SocialMessage>({ url: "/api/social/messages", method: "POST" });
export const listSocialTransferSignals = useDefineApi<any, SocialTransferSignal[]>({ url: "/api/social/transfers/signals" });
export const sendSocialTransferSignal = useDefineApi<any, boolean>({ url: "/api/social/transfers/signals", method: "POST" });
export const updateSocialFileTransferStatus = (id: string) => useDefineApi<any, SocialMessage>({ url: `/api/social/transfers/${id}/status`, method: "POST" });
export const recallSocialMessage = (id: string) => useDefineApi<any, SocialMessage>({ url: `/api/social/messages/${id}/recall`, method: "POST" });
export const createSocialFriendRequest = useDefineApi<any, SocialFriendRequest>({ url: "/api/social/friends/requests", method: "POST" });
export const handleSocialFriendRequest = (id: string) => useDefineApi<any, SocialFriendRequest>({ url: `/api/social/friends/requests/${id}/handle`, method: "POST" });
export const deleteSocialFriend = (uuid: string) => useDefineApi<any, boolean>({ url: `/api/social/friends/${uuid}`, method: "DELETE" });
export const listSocialGroups = useDefineApi<any, SocialGroup[]>({ url: "/api/social/groups" });
export const createSocialGroup = useDefineApi<any, SocialGroup>({ url: "/api/social/groups", method: "POST" });
export const searchSocialGroup = useDefineApi<any, SocialGroupSearchResult | null>({ url: "/api/social/groups/search" });
export const createSocialGroupJoinRequest = useDefineApi<any, SocialGroupJoinRequest>({ url: "/api/social/groups/join-requests", method: "POST" });
export const handleSocialGroupJoinRequest = (id: string) => useDefineApi<any, SocialGroupJoinRequest>({ url: `/api/social/groups/join-requests/${id}/handle`, method: "POST" });
export const updateSocialGroup = (id: string) => useDefineApi<any, SocialGroup>({ url: `/api/social/groups/${id}`, method: "PUT" });
export const setSocialGroupAdministrator = (id: string, uuid: string) => useDefineApi<any, SocialGroup>({ url: `/api/social/groups/${id}/administrators/${uuid}`, method: "PUT" });
export const removeSocialGroupMember = (id: string, uuid: string) => useDefineApi<any, SocialGroup>({ url: `/api/social/groups/${id}/members/${uuid}`, method: "DELETE" });
export const transferSocialGroup = (id: string) => useDefineApi<any, SocialGroup>({ url: `/api/social/groups/${id}/transfer`, method: "POST" });
export const leaveSocialGroup = (id: string) => useDefineApi<any, boolean>({ url: `/api/social/groups/${id}/leave`, method: "DELETE" });
export const deleteSocialGroup = (id: string) => useDefineApi<any, boolean>({ url: `/api/social/groups/${id}`, method: "DELETE" });
export const listSocialMoments = useDefineApi<any, SocialMoment[]>({ url: "/api/social/moments" });
export const createSocialMoment = useDefineApi<any, SocialMoment>({ url: "/api/social/moments", method: "POST" });
export const deleteSocialMoment = (id: string) => useDefineApi<any, boolean>({ url: `/api/social/moments/${id}`, method: "DELETE" });
export const createSocialMomentReply = (id: string) => useDefineApi<any, SocialMomentReply>({ url: `/api/social/moments/${id}/replies`, method: "POST" });
export const deleteSocialMomentReply = (id: string, replyId: string) => useDefineApi<any, boolean>({ url: `/api/social/moments/${id}/replies/${replyId}`, method: "DELETE" });
export const uploadSocialMedia = useDefineApi<{ data: FormData }, string>({
  url: "/api/social/media",
  method: "POST",
  headers: { "Content-Type": "multipart/form-data" }
});
export const deleteSocialMedia = useDefineApi<any, boolean>({ url: "/api/social/media", method: "DELETE" });
export const createSocialReport = useDefineApi<any, SocialReport>({ url: "/api/social/reports", method: "POST" });
export const listMySocialReports = useDefineApi<any, SocialReport[]>({ url: "/api/social/reports/mine" });
export const getMySocialBan = useDefineApi<any, SocialBan | null>({ url: "/api/social/ban/me" });
export const createSocialAppeal = useDefineApi<any, SocialAppeal>({ url: "/api/social/appeals", method: "POST" });
export const listMySocialAppeals = useDefineApi<any, SocialAppeal[]>({ url: "/api/social/appeals/mine" });
export const readSocialWarning = (id: string) => useDefineApi<any, SocialWarning>({ url: `/api/social/warnings/${id}/read`, method: "POST" });
export const listSocialModerationMessages = useDefineApi<any, SocialModerationMessage[]>({ url: "/api/social/moderation/messages" });
export const listSocialModerationConversations = useDefineApi<any, SocialModerationConversation[]>({ url: "/api/social/moderation/conversations" });
export const listSocialModerationConversationMessages = (id: string) => useDefineApi<any, SocialModerationMessage[]>({ url: `/api/social/moderation/conversations/${encodeURIComponent(id)}/messages` });
export const createSocialModerationWarning = useDefineApi<any, any>({ url: "/api/social/moderation/warnings", method: "POST" });
export const listSocialModerationGroups = useDefineApi<any, SocialGroup[]>({ url: "/api/social/moderation/groups" });
export const suspendSocialModerationGroup = (id: string) => useDefineApi<any, SocialGroup>({ url: `/api/social/moderation/groups/${id}/suspend`, method: "POST" });
export const liftSocialModerationGroupSuspension = (id: string) => useDefineApi<any, SocialGroup>({ url: `/api/social/moderation/groups/${id}/suspend`, method: "DELETE" });
export const listSocialModerationReports = useDefineApi<any, SocialReport[]>({ url: "/api/social/moderation/reports" });
export const resolveSocialModerationReport = (id: string) => useDefineApi<any, SocialReport>({ url: `/api/social/moderation/reports/${id}/resolve`, method: "POST" });
export const listSocialModerationBans = useDefineApi<any, SocialBan[]>({ url: "/api/social/moderation/bans" });
export const createSocialModerationBan = useDefineApi<any, SocialBan>({ url: "/api/social/moderation/bans", method: "POST" });
export const liftSocialModerationBan = (id: string) => useDefineApi<any, SocialBan>({ url: `/api/social/moderation/bans/${id}`, method: "DELETE" });
export const listSocialModerationAppeals = useDefineApi<any, SocialAppeal[]>({ url: "/api/social/moderation/appeals" });
export const resolveSocialModerationAppeal = (id: string) => useDefineApi<any, SocialAppeal>({ url: `/api/social/moderation/appeals/${id}/resolve`, method: "POST" });

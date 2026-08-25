export type SocialMessageKind = "public" | "private" | "group";
export type SocialFileTransferStatus = "offered" | "accepted" | "declined" | "cancelled" | "completed" | "failed";

export class SocialFileTransfer {
  id = "";
  fileName = "";
  fileSize = 0;
  mimeType = "";
  status: SocialFileTransferStatus = "offered";
  updatedAt = 0;
  completedAt = 0;
}

export class SocialMessage {
  id = "";
  kind: SocialMessageKind = "public";
  conversationId = "";
  senderUuid = "";
  senderName = "";
  recipientUuid = "";
  recipientName = "";
  groupId = "";
  content = "";
  mediaUrls: string[] = [];
  fileTransfer: SocialFileTransfer | null = null;
  createdAt = 0;
  updatedAt = 0;
  expiresAt = 0;
  recalledAt = 0;
  recalledByUuid = "";
}

export class SocialConversation {
  id = "";
  kind: SocialMessageKind = "public";
  participantUuids: string[] = [];
  groupId = "";
  messages: SocialMessage[] = [];
  updatedAt = 0;
}

export class SocialGroup {
  id = "";
  groupNumber = "";
  name = "";
  ownerUuid = "";
  administratorUuids: string[] = [];
  memberUuids: string[] = [];
  suspendedAt = 0;
  suspendedUntil = 0;
  suspensionReason = "";
  suspendedByUuid = "";
  suspendedByName = "";
  createdAt = 0;
  updatedAt = 0;
}

export class SocialFriendship {
  id = "";
  userUuids: string[] = [];
  createdAt = 0;
}

export class SocialFriendRequest {
  id = "";
  requesterUuid = "";
  targetUuid = "";
  message = "";
  status: "pending" | "accepted" | "rejected" = "pending";
  createdAt = 0;
  handledAt = 0;
}

export class SocialGroupJoinRequest {
  id = "";
  groupId = "";
  requesterUuid = "";
  message = "";
  status: "pending" | "accepted" | "rejected" = "pending";
  createdAt = 0;
  handledAt = 0;
  handlerUuid = "";
}

export class SocialMoment {
  id = "";
  authorUuid = "";
  authorName = "";
  content = "";
  imageUrls: string[] = [];
  createdAt = 0;
}

export class SocialMomentReply {
  id = "";
  momentId = "";
  authorUuid = "";
  authorName = "";
  content = "";
  createdAt = 0;
}

export type SocialReportStatus = "pending" | "reviewing" | "resolved" | "rejected";
export type SocialReportTargetType = "message" | "moment" | "user";

export class SocialReport {
  id = "";
  reporterUuid = "";
  reporterName = "";
  targetType: SocialReportTargetType = "user";
  targetId = "";
  targetUserUuid = "";
  targetUserName = "";
  category = "other";
  details = "";
  evidence = "";
  status: SocialReportStatus = "pending";
  reviewerUuid = "";
  reviewerName = "";
  resolution = "";
  createdAt = 0;
  handledAt = 0;
}

export class SocialBan {
  id = "";
  userUuid = "";
  userName = "";
  reason = "";
  reportId = "";
  expiresAt = 0;
  active = true;
  operatorUuid = "";
  operatorName = "";
  createdAt = 0;
  liftedAt = 0;
  liftedByUuid = "";
}

export type SocialAppealStatus = "pending" | "approved" | "rejected" | "closed";

export class SocialAppeal {
  id = "";
  banId = "";
  userUuid = "";
  userName = "";
  content = "";
  status: SocialAppealStatus = "pending";
  reviewerUuid = "";
  reviewerName = "";
  response = "";
  createdAt = 0;
  handledAt = 0;
}

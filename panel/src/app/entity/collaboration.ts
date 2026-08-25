export type CollaborationStatus = "pending" | "approved" | "rejected" | "cancelled";

export class StaffRole {
  id = "";
  name = "";
  description = "";
  permissions: string[] = [];
  builtIn = false;
  createdAt = 0;
  updatedAt = 0;
}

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
  sourceTicketId = "";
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

export class CollaborationApproval {
  id = "";
  requesterUuid = "";
  reviewerUuid = "";
  type = "";
  target = "";
  reason = "";
  status: CollaborationStatus = "pending";
  createdAt = 0;
  handledAt = 0;
}

export class SupportTicket {
  id = "";
  creatorUuid = "";
  assigneeUuid = "";
  daemonId = "";
  instanceUuid = "";
  subject = "";
  content = "";
  status = "open";
  reviewStatus = "pending";
  validityScore = 0;
  validityNote = "";
  reviewedByUuid = "";
  reviewedAt = 0;
  temporaryAccessUntil = 0;
  messages: Array<{
    id: string;
    authorUuid: string;
    authorName: string;
    authorType: "user" | "staff";
    content: string;
    createdAt: number;
  }> = [];
  closedAt = 0;
  createdAt = 0;
  updatedAt = 0;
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

export class CollaborationAudit {
  id = "";
  actorUuid = "";
  actorName = "";
  action = "";
  target = "";
  detail = "";
  ip = "";
  createdAt = 0;
}

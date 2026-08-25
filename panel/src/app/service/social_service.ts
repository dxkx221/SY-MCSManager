import { v4 } from "uuid";
import * as fs from "fs-extra";
import path from "path";
import Storage from "../common/storage/sys_storage";
import { PERSISTENT_UPLOAD_DIR_PATH } from "../const";
import {
  SocialConversation,
  SocialFriendRequest,
  SocialFriendship,
  SocialFileTransfer,
  SocialFileTransferStatus,
  SocialGroup,
  SocialGroupJoinRequest,
  SocialMessage,
  SocialMessageKind,
  SocialMoment,
  SocialMomentReply
  , SocialAppeal,
  SocialBan,
  SocialReport,
  SocialReportTargetType
} from "../entity/social";
import { ROLE, User } from "../entity/user";
import { execWithMutexId } from "../utils/sync";
import userSystem from "./user_service";
import { systemConfig } from "../setting";

export const PUBLIC_MESSAGE_RETENTION = 60 * 60 * 1000;
export const DIRECT_MESSAGE_RETENTION = 24 * 60 * 60 * 1000;
export const SOCIAL_MESSAGE_LIMIT = 2000;
export const SOCIAL_MESSAGE_MEDIA_LIMIT = 9;
export const SOCIAL_GROUP_MEMBER_LIMIT = 100;
export const MESSAGE_RECALL_WINDOW = 2 * 60 * 1000;
export const SOCIAL_MOMENT_IMAGE_LIMIT = 9;
export const SOCIAL_MOMENT_IMAGE_SIZE_LIMIT = 5 * 1024 * 1024;
export const SOCIAL_VIDEO_SIZE_LIMIT = 50 * 1024 * 1024;
export const SOCIAL_P2P_FILE_SIZE_LIMIT = 512 * 1024 * 1024;
const SOCIAL_MEDIA_URL_PATTERN = /^\/upload_files\/social\/[a-zA-Z0-9_-]{1,64}\/[a-f0-9]{32}\.(?:jpg|png|gif|webp|mp4|webm)$/;
const MESSAGE_RATE_LIMIT = 30;
const MESSAGE_RATE_WINDOW = 60 * 1000;
const GROUP_RATE_LIMIT = 10;
const GROUP_RATE_WINDOW = 60 * 60 * 1000;
const MOMENT_RATE_LIMIT = 10;
const MOMENT_RATE_WINDOW = 60 * 60 * 1000;
const MOMENT_REPLY_RATE_LIMIT = 30;
const MOMENT_REPLY_RATE_WINDOW = 60 * 60 * 1000;
const REPORT_RATE_LIMIT = 10;
const REPORT_RATE_WINDOW = 60 * 60 * 1000;
const TRANSFER_SIGNAL_RATE_LIMIT = 300;
const TRANSFER_SIGNAL_RATE_WINDOW = 60 * 1000;
const TRANSFER_SIGNAL_TTL = 2 * 60 * 1000;
const TRANSFER_SIGNAL_PAYLOAD_LIMIT = 20 * 1024;
const TRANSFER_SIGNAL_QUEUE_LIMIT = 1000;

type SocialTransferSignalType = "accept" | "decline" | "cancel" | "offer" | "answer" | "ice" | "complete" | "error";

interface SocialTransferSignal {
  id: string;
  transferId: string;
  senderUuid: string;
  recipientUuid: string;
  type: SocialTransferSignalType;
  payload: unknown;
  createdAt: number;
}

class SocialService {
  readonly conversations = new Map<string, SocialConversation>();
  readonly groups = new Map<string, SocialGroup>();
  readonly moments = new Map<string, SocialMoment>();
  readonly momentReplies = new Map<string, SocialMomentReply>();
  readonly friendships = new Map<string, SocialFriendship>();
  readonly friendRequests = new Map<string, SocialFriendRequest>();
  readonly groupJoinRequests = new Map<string, SocialGroupJoinRequest>();
  readonly reports = new Map<string, SocialReport>();
  readonly bans = new Map<string, SocialBan>();
  readonly appeals = new Map<string, SocialAppeal>();
  private readonly rateLimits = new Map<string, number[]>();
  private transferSignals: SocialTransferSignal[] = [];
  private cleanupTimer?: NodeJS.Timeout;

  private id() {
    return v4().replace(/-/g, "");
  }

  private consumeRateLimit(userUuid: string, action: string, limit: number, windowMs: number) {
    const now = Date.now();
    const key = `${action}:${userUuid}`;
    const attempts = (this.rateLimits.get(key) || []).filter((createdAt) => createdAt > now - windowMs);
    if (attempts.length >= limit) throw new Error("Too many requests, please try again later");
    attempts.push(now);
    this.rateLimits.set(key, attempts);
  }

  private assertModeratedContent(content: string) {
    if (systemConfig?.socialModerationEnabled === false) return;
    const blocked = (systemConfig?.socialSensitiveWords || [])
      .map((word) => String(word).trim())
      .filter(Boolean)
      .find((word) => content.includes(word));
    if (blocked) throw new Error("Content contains prohibited words");
  }

  moderationTargetError(operator: User, target: User) {
    if (operator.uuid === target.uuid) return "不能监管自己的账号";
    const operatorIsOwner = operator.permission >= ROLE.ADMIN && !operator.staffRoleId;
    if (target.permission >= ROLE.ADMIN && !operatorIsOwner) return "协管员工不能监管管理员账号";
    return "";
  }

  assertCanModerateUser(operator: User, target: User) {
    const reason = this.moderationTargetError(operator, target);
    if (!reason) return;
    const error = new Error(reason) as Error & { status?: number };
    error.status = 400;
    throw error;
  }

  moderationTargetView(operator: User, userUuid: string) {
    const target = userSystem.getInstance(userUuid);
    if (!target || target.permission < ROLE.USER) {
      return { canModerateTarget: false, moderationBlockedReason: "用户不存在" };
    }
    const moderationBlockedReason = this.moderationTargetError(operator, target);
    return { canModerateTarget: !moderationBlockedReason, moderationBlockedReason };
  }

  private privateConversationId(firstUuid: string, secondUuid: string) {
    return `private_${[firstUuid, secondUuid].sort().join("_")}`;
  }

  private friendshipId(firstUuid: string, secondUuid: string) {
    return [firstUuid, secondUuid].sort().join("_");
  }

  private groupNumber() {
    for (let attempt = 0; attempt < 100; attempt++) {
      const value = String(Math.floor(10000000 + Math.random() * 90000000));
      if (!Array.from(this.groups.values()).some((group) => group.groupNumber === value)) return value;
    }
    throw new Error("Unable to allocate a group number");
  }

  areFriends(firstUuid: string, secondUuid: string) {
    return this.friendships.has(this.friendshipId(firstUuid, secondUuid));
  }

  isGroupManager(userUuid: string, group: SocialGroup) {
    return group.ownerUuid === userUuid || (group.administratorUuids || []).includes(userUuid);
  }

  async activeGroupSuspension(groupId: string) {
    const group = this.groups.get(groupId);
    if (!group?.suspendedAt) return null;
    if (group.suspendedUntil > 0 && group.suspendedUntil <= Date.now()) {
      group.suspendedAt = 0;
      group.suspendedUntil = 0;
      group.suspensionReason = "";
      group.suspendedByUuid = "";
      group.suspendedByName = "";
      group.updatedAt = Date.now();
      await Storage.getStorage().store("SocialGroup", group.id, group);
      return null;
    }
    return group;
  }

  async assertGroupActive(groupId: string) {
    if (await this.activeGroupSuspension(groupId)) throw new Error("This group has been suspended by platform moderation");
  }

  conversationId(kind: SocialMessageKind, userUuid: string, target = "") {
    if (kind === "public") return "public";
    if (kind === "private") return this.privateConversationId(userUuid, target);
    return `group_${target}`;
  }

  async initialize() {
    this.conversations.clear();
    this.groups.clear();
    this.moments.clear();
    this.momentReplies.clear();
    this.friendships.clear();
    this.friendRequests.clear();
    this.groupJoinRequests.clear();
    this.reports.clear();
    this.bans.clear();
    this.appeals.clear();
    this.transferSignals = [];
    for (const id of await Storage.getStorage().list("SocialConversation")) {
      const item = (await Storage.getStorage().load("SocialConversation", SocialConversation, id)) as SocialConversation;
      if (item) {
        if (!Array.isArray(item.participantUuids)) item.participantUuids = [];
        if (item.kind === "private" && item.participantUuids.length !== 2) {
          const participantUuids = new Set<string>();
          for (const message of item.messages || []) {
            if (message.senderUuid) participantUuids.add(message.senderUuid);
            if (message.recipientUuid) participantUuids.add(message.recipientUuid);
          }
          item.participantUuids = Array.from(participantUuids).slice(0, 2);
        }
        if (item.kind === "group" && !item.groupId) item.groupId = item.messages?.[0]?.groupId || item.id.replace(/^group_/, "");
        for (const message of item.messages || []) {
          if (!Array.isArray(message.mediaUrls)) message.mediaUrls = [];
          if (!message.fileTransfer) message.fileTransfer = null;
        }
        this.conversations.set(id, item);
      }
    }
    for (const id of await Storage.getStorage().list("SocialGroup")) {
      const item = (await Storage.getStorage().load("SocialGroup", SocialGroup, id)) as SocialGroup;
      if (item) this.groups.set(id, item);
    }
    for (const id of await Storage.getStorage().list("SocialMoment")) {
      const item = (await Storage.getStorage().load("SocialMoment", SocialMoment, id)) as SocialMoment;
      if (item) {
        if (!Array.isArray(item.imageUrls)) item.imageUrls = [];
        this.moments.set(id, item);
      }
    }
    for (const id of await Storage.getStorage().list("SocialMomentReply")) {
      const item = (await Storage.getStorage().load("SocialMomentReply", SocialMomentReply, id)) as SocialMomentReply;
      if (item) this.momentReplies.set(id, item);
    }
    for (const id of await Storage.getStorage().list("SocialFriendship")) {
      const item = (await Storage.getStorage().load("SocialFriendship", SocialFriendship, id)) as SocialFriendship;
      if (item) this.friendships.set(id, item);
    }
    for (const id of await Storage.getStorage().list("SocialFriendRequest")) {
      const item = (await Storage.getStorage().load("SocialFriendRequest", SocialFriendRequest, id)) as SocialFriendRequest;
      if (item) this.friendRequests.set(id, item);
    }
    for (const id of await Storage.getStorage().list("SocialGroupJoinRequest")) {
      const item = (await Storage.getStorage().load("SocialGroupJoinRequest", SocialGroupJoinRequest, id)) as SocialGroupJoinRequest;
      if (item) this.groupJoinRequests.set(id, item);
    }
    for (const id of await Storage.getStorage().list("SocialReport")) {
      const item = (await Storage.getStorage().load("SocialReport", SocialReport, id)) as SocialReport;
      if (item) this.reports.set(id, item);
    }
    for (const id of await Storage.getStorage().list("SocialBan")) {
      const item = (await Storage.getStorage().load("SocialBan", SocialBan, id)) as SocialBan;
      if (item) this.bans.set(id, item);
    }
    for (const id of await Storage.getStorage().list("SocialAppeal")) {
      const item = (await Storage.getStorage().load("SocialAppeal", SocialAppeal, id)) as SocialAppeal;
      if (item) this.appeals.set(id, item);
    }
    for (const group of this.groups.values()) {
      let changed = false;
      if (!group.groupNumber) {
        group.groupNumber = this.groupNumber();
        changed = true;
      }
      if (!Array.isArray(group.administratorUuids)) {
        group.administratorUuids = [];
        changed = true;
      }
      if (typeof group.suspendedAt !== "number") {
        group.suspendedAt = 0;
        group.suspendedUntil = 0;
        group.suspensionReason = "";
        group.suspendedByUuid = "";
        group.suspendedByName = "";
        changed = true;
      }
      if (changed) await Storage.getStorage().store("SocialGroup", group.id, group);
    }
    await Promise.all(Array.from(this.groups.keys()).map((groupId) => this.activeGroupSuspension(groupId)));
    await Promise.all(Array.from(new Set(Array.from(this.bans.values()).map((item) => item.userUuid))).map((uuid) => this.activeBan(uuid)));
    await this.closeOrphanedAppeals();
    await this.cleanupExpiredMessages();
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = setInterval(() => void this.cleanupExpiredMessages(), 60 * 1000);
    this.cleanupTimer.unref?.();
  }

  async cleanupExpiredMessages() {
    const now = Date.now();
    this.transferSignals = this.transferSignals.filter((item) => item.createdAt > now - TRANSFER_SIGNAL_TTL);
    const expiredMediaUrls = new Set<string>();
    for (const [id, conversation] of this.conversations) {
      await execWithMutexId(`social-conversation-${id}`, async () => {
        const current = this.conversations.get(id) || conversation;
        for (const item of current.messages || []) {
          if (item.expiresAt <= now) (item.mediaUrls || []).forEach((url) => expiredMediaUrls.add(url));
        }
        const messages = (current.messages || []).filter((item) => item.expiresAt > now);
        if (messages.length === current.messages?.length) return;
        if (messages.length === 0 && current.kind !== "private") {
          this.conversations.delete(id);
          await Storage.getStorage().delete("SocialConversation", id);
        } else {
          current.messages = messages;
          if (messages.length) current.updatedAt = messages[messages.length - 1].createdAt;
          await Storage.getStorage().store("SocialConversation", id, current);
        }
      });
    }
    await Promise.all(Array.from(expiredMediaUrls).map((url) => this.removeMediaIfUnreferenced(url)));
  }

  private normalizeMessageMediaUrls(senderUuid: string, rawMediaUrls: unknown) {
    const urls = Array.isArray(rawMediaUrls) ? rawMediaUrls.map(String) : [];
    if (urls.length > SOCIAL_MESSAGE_MEDIA_LIMIT) throw new Error("A message can contain up to 9 attachments");
    const prefix = `/upload_files/social/${senderUuid}/`;
    const unique = Array.from(new Set(urls));
    if (unique.some((url) => !url.startsWith(prefix) || !SOCIAL_MEDIA_URL_PATTERN.test(url))) {
      throw new Error("Invalid social media path");
    }
    return unique;
  }

  private normalizeFileTransfer(kind: SocialMessageKind, raw: unknown) {
    if (!raw || typeof raw !== "object") return null;
    if (kind !== "private") throw new Error("Peer-to-peer files are available in private chats only");
    const source = raw as Record<string, unknown>;
    const fileName = String(source.fileName || "")
      .split(/[\\/]/)
      .pop()!
      .replace(/[\x00-\x1f\x7f]/g, "")
      .trim()
      .slice(0, 255);
    const fileSize = Number(source.fileSize);
    const mimeType = String(source.mimeType || "application/octet-stream").trim().slice(0, 120) || "application/octet-stream";
    if (!fileName) throw new Error("A file name is required");
    if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > SOCIAL_P2P_FILE_SIZE_LIMIT) {
      throw new Error("The peer-to-peer file size is invalid");
    }
    this.assertModeratedContent(fileName);
    return Object.assign(new SocialFileTransfer(), {
      id: this.id(),
      fileName,
      fileSize,
      mimeType,
      status: "offered" as SocialFileTransferStatus,
      updatedAt: Date.now()
    });
  }

  canReadConversation(userUuid: string, kind: SocialMessageKind, target = "") {
    if (kind === "public") return true;
    if (kind === "private") return Boolean(target && userSystem.getInstance(target) && this.areFriends(userUuid, target));
    return Boolean(this.groups.get(target)?.memberUuids.includes(userUuid));
  }

  async listMessages(userUuid: string, kind: SocialMessageKind, target = "", after = 0) {
    if (!this.canReadConversation(userUuid, kind, target)) throw new Error("Conversation access denied");
    await this.cleanupExpiredMessages();
    const id = this.conversationId(kind, userUuid, target);
    return (this.conversations.get(id)?.messages || [])
      .filter((item) => item.createdAt > after);
  }

  async syncMessages(userUuid: string, after = 0) {
    await this.cleanupExpiredMessages();
    const messages: SocialMessage[] = [];
    for (const conversation of this.conversations.values()) {
      if (conversation.kind === "public") continue;
      if (conversation.kind === "private") {
        for (const item of conversation.messages || []) {
          if ((item.senderUuid === userUuid || item.recipientUuid === userUuid) && Math.max(item.createdAt, item.updatedAt || 0, item.recalledAt || 0) > after) messages.push(item);
        }
        continue;
      }
      const groupId = conversation.messages?.[0]?.groupId || conversation.id.replace(/^group_/, "");
      if (!this.groups.get(groupId)?.memberUuids.includes(userUuid)) continue;
      messages.push(...(conversation.messages || []).filter((item) => Math.max(item.createdAt, item.updatedAt || 0, item.recalledAt || 0) > after));
    }
    return messages.sort((a, b) => a.createdAt - b.createdAt);
  }

  async sendMessage(sender: User, kind: SocialMessageKind, target: string, rawContent: unknown, rawMediaUrls: unknown, rawFileTransfer?: unknown) {
    await this.assertSocialAccess(sender.uuid);
    this.consumeRateLimit(sender.uuid, "message", MESSAGE_RATE_LIMIT, MESSAGE_RATE_WINDOW);
    const content = String(rawContent || "").trim();
    const mediaUrls = this.normalizeMessageMediaUrls(sender.uuid, rawMediaUrls);
    const fileTransfer = this.normalizeFileTransfer(kind, rawFileTransfer);
    if ((!content && !mediaUrls.length && !fileTransfer) || content.length > SOCIAL_MESSAGE_LIMIT) throw new Error("A message needs text, media, or a file and can contain up to 2000 characters");
    if (content) this.assertModeratedContent(content);
    if (!this.canReadConversation(sender.uuid, kind, target)) throw new Error("Conversation access denied");
    if (kind === "group") await this.assertGroupActive(target);
    if (kind === "private" && target === sender.uuid) throw new Error("You cannot send a private message to yourself");
    const recipient = kind === "private" ? userSystem.getInstance(target) : undefined;
    if (kind === "private" && (!recipient || recipient.permission < 1)) throw new Error("Recipient not found");

    const now = Date.now();
    const conversationId = this.conversationId(kind, sender.uuid, target);
    const message = Object.assign(new SocialMessage(), {
      id: this.id(),
      kind,
      conversationId,
      senderUuid: sender.uuid,
      senderName: sender.userName,
      recipientUuid: kind === "private" ? target : "",
      recipientName: kind === "private" ? recipient!.userName : "",
      groupId: kind === "group" ? target : "",
      content,
      mediaUrls,
      fileTransfer,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + (kind === "public" ? PUBLIC_MESSAGE_RETENTION : DIRECT_MESSAGE_RETENTION)
    });
    await execWithMutexId(`social-conversation-${conversationId}`, async () => {
      const conversation = this.conversations.get(conversationId) || Object.assign(new SocialConversation(), { id: conversationId, kind });
      if (kind === "private") conversation.participantUuids = [sender.uuid, target].sort();
      if (kind === "group") conversation.groupId = target;
      conversation.messages = [...(conversation.messages || []).filter((item) => item.expiresAt > now), message];
      conversation.updatedAt = now;
      this.conversations.set(conversationId, conversation);
      await Storage.getStorage().store("SocialConversation", conversationId, conversation);
    });
    return message;
  }

  private findFileTransfer(transferId: string) {
    for (const conversation of this.conversations.values()) {
      const message = (conversation.messages || []).find((item) => item.fileTransfer?.id === transferId);
      if (message?.fileTransfer) return { conversation, message, transfer: message.fileTransfer };
    }
    return null;
  }

  private assertTransferParticipant(userUuid: string, transferId: string) {
    const found = this.findFileTransfer(transferId);
    if (!found || found.message.kind !== "private") throw new Error("Peer-to-peer transfer not found");
    if (found.message.senderUuid !== userUuid && found.message.recipientUuid !== userUuid) throw new Error("Transfer access denied");
    return found;
  }

  async updateFileTransferStatus(user: User, transferId: string, rawStatus: unknown) {
    await this.assertSocialAccess(user.uuid);
    const found = this.assertTransferParticipant(user.uuid, transferId);
    const status = String(rawStatus || "") as SocialFileTransferStatus;
    const allowed = new Set<SocialFileTransferStatus>(["accepted", "declined", "cancelled", "completed", "failed"]);
    if (!allowed.has(status)) throw new Error("Invalid peer-to-peer transfer status");
    const isSender = found.message.senderUuid === user.uuid;
    if ((status === "accepted" || status === "declined") && isSender) throw new Error("Only the recipient can respond to a file transfer");
    if (status === "cancelled" && !isSender) throw new Error("Only the sender can cancel a file transfer");
    const transitions: Record<SocialFileTransferStatus, SocialFileTransferStatus[]> = {
      offered: ["accepted", "declined", "cancelled", "failed"],
      accepted: ["cancelled", "completed", "failed"],
      declined: [],
      cancelled: [],
      completed: [],
      failed: []
    };
    if (!transitions[found.transfer.status].includes(status)) throw new Error("The file transfer status can no longer be changed");
    const now = Date.now();
    found.transfer.status = status;
    found.transfer.updatedAt = now;
    if (status === "completed") found.transfer.completedAt = now;
    found.message.updatedAt = now;
    found.conversation.updatedAt = now;
    await Storage.getStorage().store("SocialConversation", found.conversation.id, found.conversation);
    return found.message;
  }

  async queueTransferSignal(user: User, raw: any) {
    await this.assertSocialAccess(user.uuid);
    this.consumeRateLimit(user.uuid, "transfer-signal", TRANSFER_SIGNAL_RATE_LIMIT, TRANSFER_SIGNAL_RATE_WINDOW);
    const transferId = String(raw?.transferId || "");
    const recipientUuid = String(raw?.recipientUuid || "");
    const type = String(raw?.type || "") as SocialTransferSignalType;
    if (!/^[a-f0-9]{32}$/.test(transferId)) throw new Error("Invalid peer-to-peer transfer ID");
    if (!new Set<SocialTransferSignalType>(["accept", "decline", "cancel", "offer", "answer", "ice", "complete", "error"]).has(type)) {
      throw new Error("Invalid peer-to-peer signal type");
    }
    const found = this.assertTransferParticipant(user.uuid, transferId);
    const expectedRecipient = found.message.senderUuid === user.uuid ? found.message.recipientUuid : found.message.senderUuid;
    if (recipientUuid !== expectedRecipient) throw new Error("Invalid peer-to-peer signal recipient");
    const payload = raw?.payload ?? null;
    if (Buffer.byteLength(JSON.stringify(payload), "utf8") > TRANSFER_SIGNAL_PAYLOAD_LIMIT) throw new Error("Peer-to-peer signal is too large");
    const now = Date.now();
    this.transferSignals = this.transferSignals.filter((item) => item.createdAt > now - TRANSFER_SIGNAL_TTL);
    this.transferSignals.push({ id: this.id(), transferId, senderUuid: user.uuid, recipientUuid, type, payload, createdAt: now });
    if (this.transferSignals.length > TRANSFER_SIGNAL_QUEUE_LIMIT) {
      this.transferSignals.splice(0, this.transferSignals.length - TRANSFER_SIGNAL_QUEUE_LIMIT);
    }
    return true;
  }

  drainTransferSignals(userUuid: string) {
    const now = Date.now();
    const active = this.transferSignals.filter((item) => item.createdAt > now - TRANSFER_SIGNAL_TTL);
    const owned = active.filter((item) => item.recipientUuid === userUuid);
    this.transferSignals = active.filter((item) => item.recipientUuid !== userUuid);
    return owned;
  }

  async listModerationMessages(after = 0, kind = "", query = "") {
    await this.cleanupExpiredMessages();
    const normalizedQuery = String(query || "").trim().toLowerCase();
    const messages: SocialMessage[] = [];
    for (const conversation of this.conversations.values()) {
      messages.push(...(conversation.messages || []).filter((item) => {
        if (item.createdAt <= after || (kind && item.kind !== kind)) return false;
        if (!normalizedQuery) return true;
        const group = item.kind === "group" ? this.groups.get(item.groupId) : undefined;
        return [item.senderName, item.recipientName, item.content, item.fileTransfer?.fileName, group?.name, group?.groupNumber]
          .some((value) => String(value || "").toLowerCase().includes(normalizedQuery));
      }));
    }
    return messages.sort((a, b) => b.createdAt - a.createdAt).slice(0, 500).map((item) => {
      const group = item.kind === "group" ? this.groups.get(item.groupId) : undefined;
      return {
        ...item,
        groupName: group?.name || "",
        groupNumber: group?.groupNumber || "",
        groupSuspended: Boolean(group?.suspendedAt)
      };
    });
  }

  async listModerationConversations() {
    await this.cleanupExpiredMessages();
    const publicConversation = this.conversations.get("public");
    const result: Array<{
      id: string;
      kind: SocialMessageKind;
      participantUuids: string[];
      groupId: string;
      groupName: string;
      groupNumber: string;
      groupSuspended: boolean;
      memberCount: number;
      messageCount: number;
      updatedAt: number;
    }> = [{
      id: "public",
      kind: "public",
      participantUuids: [],
      groupId: "",
      groupName: "",
      groupNumber: "",
      groupSuspended: false,
      memberCount: 0,
      messageCount: publicConversation?.messages?.length || 0,
      updatedAt: publicConversation?.updatedAt || 0
    }];

    for (const conversation of this.conversations.values()) {
      if (conversation.kind !== "private") continue;
      const participantUuids = Array.from(new Set((conversation.participantUuids || []).filter(Boolean)));
      if (participantUuids.length !== 2) continue;
      result.push({
        id: conversation.id,
        kind: "private",
        participantUuids,
        groupId: "",
        groupName: "",
        groupNumber: "",
        groupSuspended: false,
        memberCount: 2,
        messageCount: conversation.messages?.length || 0,
        updatedAt: conversation.updatedAt || 0
      });
    }

    for (const group of this.groups.values()) {
      const conversation = this.conversations.get(this.conversationId("group", "", group.id));
      result.push({
        id: `group_${group.id}`,
        kind: "group",
        participantUuids: [...group.memberUuids],
        groupId: group.id,
        groupName: group.name,
        groupNumber: group.groupNumber,
        groupSuspended: Boolean(group.suspendedAt),
        memberCount: group.memberUuids.length,
        messageCount: conversation?.messages?.length || 0,
        updatedAt: conversation?.updatedAt || group.updatedAt || group.createdAt
      });
    }
    return result;
  }

  async listModerationConversationMessages(conversationId: string) {
    await this.cleanupExpiredMessages();
    if (conversationId === "public") {
      return [...(this.conversations.get("public")?.messages || [])].sort((a, b) => a.createdAt - b.createdAt);
    }
    if (conversationId.startsWith("group_")) {
      const groupId = conversationId.slice("group_".length);
      if (!this.groups.has(groupId)) throw new Error("Group not found");
    }
    const conversation = this.conversations.get(conversationId);
    if (!conversation) {
      if (conversationId.startsWith("group_")) return [];
      throw new Error("Conversation not found");
    }
    return [...(conversation.messages || [])].sort((a, b) => a.createdAt - b.createdAt);
  }

  async recallMessage(actor: User, messageId: string) {
    await this.assertSocialAccess(actor.uuid);
    for (const conversation of this.conversations.values()) {
      const message = (conversation.messages || []).find((item) => item.id === messageId);
      if (!message) continue;
      const ownMessage = message.senderUuid === actor.uuid;
      const group = message.kind === "group" ? this.groups.get(message.groupId) : undefined;
      const groupManager = Boolean(group && this.isGroupManager(actor.uuid, group));
      if (!ownMessage && !groupManager) throw new Error("Message recall denied");
      if (ownMessage && Date.now() - message.createdAt > MESSAGE_RECALL_WINDOW && !groupManager) {
        throw new Error("The recall window has expired");
      }
      if (message.recalledAt) return message;
      const mediaUrls = [...(message.mediaUrls || [])];
      if (message.fileTransfer && ["offered", "accepted"].includes(message.fileTransfer.status)) {
        message.fileTransfer.status = "cancelled";
        message.fileTransfer.updatedAt = Date.now();
        this.transferSignals = this.transferSignals.filter((item) => item.transferId !== message.fileTransfer?.id);
      }
      message.content = "";
      message.mediaUrls = [];
      message.recalledAt = Date.now();
      message.updatedAt = message.recalledAt;
      message.recalledByUuid = actor.uuid;
      await Storage.getStorage().store("SocialConversation", conversation.id, conversation);
      await Promise.all(mediaUrls.map((url) => this.removeMediaIfUnreferenced(url)));
      return message;
    }
    throw new Error("Message not found");
  }

  listFriends(userUuid: string) {
    const uuids = new Set<string>();
    for (const friendship of this.friendships.values()) {
      if (!friendship.userUuids.includes(userUuid)) continue;
      friendship.userUuids.filter((uuid) => uuid !== userUuid).forEach((uuid) => uuids.add(uuid));
    }
    return Array.from(uuids);
  }

  listFriendRequests(userUuid: string) {
    return Array.from(this.friendRequests.values())
      .filter((item) => item.requesterUuid === userUuid || item.targetUuid === userUuid)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async createFriendRequest(requester: User, targetUuid: string, rawMessage: unknown) {
    await this.assertSocialAccess(requester.uuid);
    this.consumeRateLimit(requester.uuid, "friend-request", 20, 60 * 60 * 1000);
    if (targetUuid === requester.uuid) throw new Error("You cannot add yourself");
    const target = userSystem.getInstance(targetUuid);
    if (!target || target.permission < 1) throw new Error("User not found");
    if (this.areFriends(requester.uuid, targetUuid)) throw new Error("You are already friends");
    const pending = Array.from(this.friendRequests.values()).find((item) =>
      item.status === "pending" &&
      ((item.requesterUuid === requester.uuid && item.targetUuid === targetUuid) ||
        (item.requesterUuid === targetUuid && item.targetUuid === requester.uuid))
    );
    if (pending) throw new Error("A friend request is already pending");
    const request = Object.assign(new SocialFriendRequest(), {
      id: this.id(), requesterUuid: requester.uuid, targetUuid,
      message: String(rawMessage || "").trim().slice(0, 200), createdAt: Date.now()
    });
    this.friendRequests.set(request.id, request);
    await Storage.getStorage().store("SocialFriendRequest", request.id, request);
    return request;
  }

  async handleFriendRequest(userUuid: string, requestId: string, accept: boolean) {
    await this.assertSocialAccess(userUuid);
    const request = this.friendRequests.get(requestId);
    if (!request || request.targetUuid !== userUuid || request.status !== "pending") throw new Error("Friend request not found");
    request.status = accept ? "accepted" : "rejected";
    request.handledAt = Date.now();
    await Storage.getStorage().store("SocialFriendRequest", request.id, request);
    if (accept) {
      const id = this.friendshipId(request.requesterUuid, request.targetUuid);
      const friendship = Object.assign(new SocialFriendship(), { id, userUuids: [request.requesterUuid, request.targetUuid].sort(), createdAt: Date.now() });
      this.friendships.set(id, friendship);
      await Storage.getStorage().store("SocialFriendship", id, friendship);
    }
    return request;
  }

  async removeFriend(userUuid: string, targetUuid: string) {
    await this.assertSocialAccess(userUuid);
    const id = this.friendshipId(userUuid, targetUuid);
    if (!this.friendships.has(id)) throw new Error("Friend not found");
    this.friendships.delete(id);
    await Storage.getStorage().delete("SocialFriendship", id);
  }

  listGroups(userUuid: string) {
    return Array.from(this.groups.values())
      .filter((item) => item.memberUuids.includes(userUuid))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async createGroup(owner: User, rawName: unknown, rawMemberUuids: unknown) {
    await this.assertSocialAccess(owner.uuid);
    this.consumeRateLimit(owner.uuid, "group", GROUP_RATE_LIMIT, GROUP_RATE_WINDOW);
    const name = String(rawName || "").trim().slice(0, 60);
    if (!name) throw new Error("Group name is required");
    const requested = Array.isArray(rawMemberUuids) ? rawMemberUuids.map(String) : [];
    if (requested.some((uuid) => !this.areFriends(owner.uuid, uuid))) throw new Error("Only friends can be invited to a new group");
    const memberUuids = Array.from(new Set([owner.uuid, ...requested]));
    if (memberUuids.length < 2) throw new Error("Add at least one other member");
    if (memberUuids.length > SOCIAL_GROUP_MEMBER_LIMIT) throw new Error("A group can contain up to 100 members");
    if (memberUuids.some((uuid) => !userSystem.getInstance(uuid) || userSystem.getInstance(uuid)!.permission < 1)) throw new Error("One or more users do not exist");
    const now = Date.now();
    const group = Object.assign(new SocialGroup(), { id: this.id(), groupNumber: this.groupNumber(), name, ownerUuid: owner.uuid, administratorUuids: [], memberUuids, createdAt: now, updatedAt: now });
    this.groups.set(group.id, group);
    await Storage.getStorage().store("SocialGroup", group.id, group);
    return group;
  }

  async updateGroup(ownerUuid: string, groupId: string, rawName: unknown, rawMemberUuids: unknown) {
    await this.assertSocialAccess(ownerUuid);
    const group = this.groups.get(groupId);
    if (!group || group.ownerUuid !== ownerUuid) throw new Error("Only the group owner can manage members");
    const name = String(rawName ?? group.name).trim().slice(0, 60);
    const requested = Array.isArray(rawMemberUuids) ? rawMemberUuids.map(String) : group.memberUuids;
    const memberUuids = Array.from(new Set([ownerUuid, ...requested]));
    if (!name) throw new Error("Group name is required");
    if (memberUuids.length < 2 || memberUuids.length > SOCIAL_GROUP_MEMBER_LIMIT) throw new Error("A group must contain 2 to 100 members");
    if (memberUuids.some((uuid) => !userSystem.getInstance(uuid) || userSystem.getInstance(uuid)!.permission < 1)) throw new Error("One or more users do not exist");
    group.name = name;
    group.memberUuids = memberUuids;
    group.administratorUuids = (group.administratorUuids || []).filter((uuid) => memberUuids.includes(uuid) && uuid !== ownerUuid);
    group.updatedAt = Date.now();
    await Storage.getStorage().store("SocialGroup", group.id, group);
    return group;
  }

  findGroupByNumber(groupNumber: string) {
    return Array.from(this.groups.values()).find((group) => group.groupNumber === groupNumber) || null;
  }

  listGroupJoinRequests(userUuid: string) {
    return Array.from(this.groupJoinRequests.values()).filter((request) => {
      if (request.requesterUuid === userUuid) return true;
      const group = this.groups.get(request.groupId);
      return Boolean(group && this.isGroupManager(userUuid, group));
    }).sort((a, b) => b.createdAt - a.createdAt);
  }

  async createGroupJoinRequest(requester: User, groupNumber: string, rawMessage: unknown) {
    await this.assertSocialAccess(requester.uuid);
    this.consumeRateLimit(requester.uuid, "group-join", 20, 60 * 60 * 1000);
    const group = this.findGroupByNumber(groupNumber);
    if (!group) throw new Error("Group not found");
    await this.assertGroupActive(group.id);
    if (group.memberUuids.includes(requester.uuid)) throw new Error("You are already in this group");
    const pending = Array.from(this.groupJoinRequests.values()).find((item) => item.groupId === group.id && item.requesterUuid === requester.uuid && item.status === "pending");
    if (pending) throw new Error("A join request is already pending");
    const request = Object.assign(new SocialGroupJoinRequest(), {
      id: this.id(), groupId: group.id, requesterUuid: requester.uuid,
      message: String(rawMessage || "").trim().slice(0, 200), createdAt: Date.now()
    });
    this.groupJoinRequests.set(request.id, request);
    await Storage.getStorage().store("SocialGroupJoinRequest", request.id, request);
    return request;
  }

  async handleGroupJoinRequest(managerUuid: string, requestId: string, accept: boolean) {
    await this.assertSocialAccess(managerUuid);
    const request = this.groupJoinRequests.get(requestId);
    const group = request ? this.groups.get(request.groupId) : undefined;
    if (!request || !group || request.status !== "pending" || !this.isGroupManager(managerUuid, group)) throw new Error("Join request not found");
    if (accept) await this.assertGroupActive(group.id);
    request.status = accept ? "accepted" : "rejected";
    request.handledAt = Date.now();
    request.handlerUuid = managerUuid;
    if (accept && !group.memberUuids.includes(request.requesterUuid)) {
      if (group.memberUuids.length >= SOCIAL_GROUP_MEMBER_LIMIT) throw new Error("The group is full");
      group.memberUuids.push(request.requesterUuid);
      group.updatedAt = Date.now();
      await Storage.getStorage().store("SocialGroup", group.id, group);
    }
    await Storage.getStorage().store("SocialGroupJoinRequest", request.id, request);
    return request;
  }

  async setGroupAdministrator(ownerUuid: string, groupId: string, memberUuid: string, enabled: boolean) {
    await this.assertSocialAccess(ownerUuid);
    const group = this.groups.get(groupId);
    if (!group || group.ownerUuid !== ownerUuid) throw new Error("Only the group owner can manage administrators");
    if (memberUuid === ownerUuid || !group.memberUuids.includes(memberUuid)) throw new Error("Group member not found");
    const administrators = new Set(group.administratorUuids || []);
    enabled ? administrators.add(memberUuid) : administrators.delete(memberUuid);
    group.administratorUuids = Array.from(administrators);
    group.updatedAt = Date.now();
    await Storage.getStorage().store("SocialGroup", group.id, group);
    return group;
  }

  async removeGroupMember(managerUuid: string, groupId: string, memberUuid: string) {
    await this.assertSocialAccess(managerUuid);
    const group = this.groups.get(groupId);
    if (!group || !this.isGroupManager(managerUuid, group)) throw new Error("Group management permission is required");
    if (memberUuid === group.ownerUuid || memberUuid === managerUuid) throw new Error("This member cannot be removed");
    if ((group.administratorUuids || []).includes(memberUuid) && managerUuid !== group.ownerUuid) throw new Error("Administrators can only be removed by the group owner");
    group.memberUuids = group.memberUuids.filter((uuid) => uuid !== memberUuid);
    group.administratorUuids = (group.administratorUuids || []).filter((uuid) => uuid !== memberUuid);
    group.updatedAt = Date.now();
    await Storage.getStorage().store("SocialGroup", group.id, group);
    return group;
  }

  async transferGroup(ownerUuid: string, groupId: string, targetUuid: string) {
    await this.assertSocialAccess(ownerUuid);
    const group = this.groups.get(groupId);
    if (!group || group.ownerUuid !== ownerUuid) throw new Error("Only the group owner can transfer ownership");
    if (!group.memberUuids.includes(targetUuid) || targetUuid === ownerUuid) throw new Error("Target member not found");
    group.ownerUuid = targetUuid;
    group.administratorUuids = Array.from(new Set([...(group.administratorUuids || []).filter((uuid) => uuid !== targetUuid), ownerUuid]));
    group.updatedAt = Date.now();
    await Storage.getStorage().store("SocialGroup", group.id, group);
    return group;
  }

  async leaveGroup(userUuid: string, groupId: string) {
    await this.assertSocialAccess(userUuid);
    const group = this.groups.get(groupId);
    if (!group || !group.memberUuids.includes(userUuid)) throw new Error("Group not found");
    if (group.ownerUuid === userUuid) throw new Error("The group owner cannot leave; transfer ownership or delete the group");
    group.memberUuids = group.memberUuids.filter((uuid) => uuid !== userUuid);
    group.updatedAt = Date.now();
    await Storage.getStorage().store("SocialGroup", group.id, group);
  }

  async deleteGroup(ownerUuid: string, groupId: string) {
    await this.assertSocialAccess(ownerUuid);
    const group = this.groups.get(groupId);
    if (!group || group.ownerUuid !== ownerUuid) throw new Error("Only the group owner can delete the group");
    const conversationId = this.conversationId("group", ownerUuid, groupId);
    const mediaUrls = (this.conversations.get(conversationId)?.messages || []).reduce<string[]>((urls, item) => {
      urls.push(...(item.mediaUrls || []));
      return urls;
    }, []);
    this.groups.delete(groupId);
    this.conversations.delete(conversationId);
    await Promise.all([
      Storage.getStorage().delete("SocialGroup", groupId),
      Storage.getStorage().delete("SocialConversation", conversationId),
      ...mediaUrls.map((url) => this.removeMediaIfUnreferenced(url))
    ]);
  }

  listMoments() {
    return Array.from(this.moments.values()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 200);
  }

  listMomentReplies(momentId: string) {
    return Array.from(this.momentReplies.values())
      .filter((item) => item.momentId === momentId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  private normalizeMomentImageUrls(authorUuid: string, rawImageUrls: unknown) {
    const urls = Array.isArray(rawImageUrls) ? rawImageUrls.map(String) : [];
    if (urls.length > SOCIAL_MOMENT_IMAGE_LIMIT) throw new Error("A post can contain up to 9 images");
    const prefix = `/upload_files/social/${authorUuid}/`;
    const pattern = /^\/upload_files\/social\/[a-zA-Z0-9_-]{1,64}\/[a-f0-9]{32}\.(?:jpg|png|gif|webp)$/;
    const unique = Array.from(new Set(urls));
    if (unique.some((url) => !url.startsWith(prefix) || !pattern.test(url))) {
      throw new Error("Invalid social image path");
    }
    return unique;
  }

  private async removeMomentImages(moment: SocialMoment) {
    await Promise.all((moment.imageUrls || []).map((url) => this.removeMediaIfUnreferenced(url)));
  }

  async removeOwnedMedia(userUuid: string, rawUrl: unknown) {
    const url = String(rawUrl || "");
    const prefix = `/upload_files/social/${userUuid}/`;
    if (!url.startsWith(prefix) || !SOCIAL_MEDIA_URL_PATTERN.test(url)) {
      throw new Error("Invalid social media path");
    }
    if (this.isMediaReferenced(url)) {
      throw new Error("Published media cannot be removed directly");
    }
    await this.removeMediaFile(url);
  }

  private isMediaReferenced(url: string) {
    if (Array.from(this.moments.values()).some((moment) => (moment.imageUrls || []).includes(url))) return true;
    return Array.from(this.conversations.values()).some((conversation) =>
      (conversation.messages || []).some((message) => (message.mediaUrls || []).includes(url))
    );
  }

  private async removeMediaIfUnreferenced(url: string) {
    if (this.isMediaReferenced(url)) return;
    await this.removeMediaFile(url);
  }

  private async removeMediaFile(url: string) {
    if (!SOCIAL_MEDIA_URL_PATTERN.test(url)) return;
    const relativePath = url.replace(/^\/upload_files\//, "");
    await fs.remove(path.join(PERSISTENT_UPLOAD_DIR_PATH, relativePath));
  }

  async createMoment(author: User, rawContent: unknown, rawImageUrls: unknown) {
    await this.assertSocialAccess(author.uuid);
    this.consumeRateLimit(author.uuid, "moment", MOMENT_RATE_LIMIT, MOMENT_RATE_WINDOW);
    const content = String(rawContent || "").trim();
    const imageUrls = this.normalizeMomentImageUrls(author.uuid, rawImageUrls);
    if ((!content && !imageUrls.length) || content.length > SOCIAL_MESSAGE_LIMIT) throw new Error("A post needs text or an image and can contain up to 2000 characters");
    if (content) this.assertModeratedContent(content);
    const moment = Object.assign(new SocialMoment(), { id: this.id(), authorUuid: author.uuid, authorName: author.userName, content, imageUrls, createdAt: Date.now() });
    this.moments.set(moment.id, moment);
    await Storage.getStorage().store("SocialMoment", moment.id, moment);
    return moment;
  }

  async createMomentReply(author: User, momentId: string, rawContent: unknown) {
    await this.assertSocialAccess(author.uuid);
    this.consumeRateLimit(author.uuid, "moment-reply", MOMENT_REPLY_RATE_LIMIT, MOMENT_REPLY_RATE_WINDOW);
    if (!this.moments.has(momentId)) throw new Error("Post not found");
    const content = String(rawContent || "").trim();
    if (!content || content.length > 500) throw new Error("Reply must be between 1 and 500 characters");
    this.assertModeratedContent(content);
    const reply = Object.assign(new SocialMomentReply(), {
      id: this.id(), momentId, authorUuid: author.uuid, authorName: author.userName, content, createdAt: Date.now()
    });
    this.momentReplies.set(reply.id, reply);
    await Storage.getStorage().store("SocialMomentReply", reply.id, reply);
    return reply;
  }

  async deleteMomentReply(actor: User, momentId: string, replyId: string) {
    await this.assertSocialAccess(actor.uuid);
    const reply = this.momentReplies.get(replyId);
    if (!reply || reply.momentId !== momentId) throw new Error("Reply not found");
    if (reply.authorUuid !== actor.uuid && actor.permission < 10) throw new Error("Reply deletion denied");
    this.momentReplies.delete(replyId);
    await Storage.getStorage().delete("SocialMomentReply", replyId);
  }

  async deleteMoment(actor: User, id: string) {
    await this.assertSocialAccess(actor.uuid);
    const moment = this.moments.get(id);
    if (!moment) throw new Error("Post not found");
    if (moment.authorUuid !== actor.uuid && actor.permission < 10) throw new Error("Post deletion denied");
    this.moments.delete(id);
    const replyIds = this.listMomentReplies(id).map((item) => item.id);
    replyIds.forEach((replyId) => this.momentReplies.delete(replyId));
    await Promise.all([
      Storage.getStorage().delete("SocialMoment", id),
      ...replyIds.map((replyId) => Storage.getStorage().delete("SocialMomentReply", replyId)),
      this.removeMomentImages(moment)
    ]);
  }

  private async closePendingAppealsForBan(banId: string, reviewer?: User) {
    const now = Date.now();
    const pending = Array.from(this.appeals.values()).filter((item) => item.banId === banId && item.status === "pending");
    await Promise.all(pending.map(async (item) => {
      item.status = "closed";
      item.reviewerUuid = reviewer?.uuid || "";
      item.reviewerName = reviewer?.userName || "";
      item.response = "The suspension ended before this appeal was reviewed";
      item.handledAt = now;
      await Storage.getStorage().store("SocialAppeal", item.id, item);
    }));
  }

  private async closeOrphanedAppeals() {
    const banIds = new Set(Array.from(this.appeals.values())
      .filter((item) => item.status === "pending" && !this.bans.get(item.banId)?.active)
      .map((item) => item.banId));
    await Promise.all(Array.from(banIds).map((banId) => this.closePendingAppealsForBan(banId)));
  }

  async activeBan(userUuid: string) {
    const now = Date.now();
    const items = Array.from(this.bans.values()).filter((item) => item.userUuid === userUuid && item.active);
    for (const item of items) {
      if (item.expiresAt > 0 && item.expiresAt <= now) {
        item.active = false;
        item.liftedAt = now;
        await Promise.all([
          Storage.getStorage().store("SocialBan", item.id, item),
          this.closePendingAppealsForBan(item.id)
        ]);
      }
    }
    return items.find((item) => item.active) || null;
  }

  async assertSocialAccess(userUuid: string) {
    const ban = await this.activeBan(userUuid);
    if (ban) throw new Error("Your social account is suspended");
  }

  async registerMediaUpload(userUuid: string) {
    await this.assertSocialAccess(userUuid);
    this.consumeRateLimit(userUuid, "social-media", 30, 60 * 60 * 1000);
  }

  private findMessage(messageId: string) {
    for (const conversation of this.conversations.values()) {
      const message = (conversation.messages || []).find((item) => item.id === messageId);
      if (message) return message;
    }
    return null;
  }

  async createReport(reporter: User, raw: any) {
    await this.assertSocialAccess(reporter.uuid);
    this.consumeRateLimit(reporter.uuid, "report", REPORT_RATE_LIMIT, REPORT_RATE_WINDOW);
    const targetType = String(raw?.targetType || "") as SocialReportTargetType;
    if (!(["message", "moment", "user"] as string[]).includes(targetType)) throw new Error("Invalid report target");
    const targetId = String(raw?.targetId || "");
    let targetUserUuid = String(raw?.targetUserUuid || "");
    let targetUserName = "";
    let evidence = "";
    if (targetType === "message") {
      const item = this.findMessage(targetId);
      if (!item) throw new Error("The message is no longer available for reporting");
      if (item.senderUuid === reporter.uuid) throw new Error("You cannot report your own message");
      if (item.kind === "private" && item.recipientUuid !== reporter.uuid) throw new Error("Report access denied");
      if (item.kind === "group" && !this.groups.get(item.groupId)?.memberUuids.includes(reporter.uuid)) throw new Error("Report access denied");
      targetUserUuid = item.senderUuid;
      targetUserName = item.senderName;
      evidence = JSON.stringify({ kind: item.kind, content: item.content, mediaUrls: item.mediaUrls || [], createdAt: item.createdAt, conversationId: item.conversationId });
    } else if (targetType === "moment") {
      const item = this.moments.get(targetId);
      if (!item) throw new Error("Post not found");
      if (item.authorUuid === reporter.uuid) throw new Error("You cannot report your own post");
      targetUserUuid = item.authorUuid;
      targetUserName = item.authorName;
      evidence = JSON.stringify({ content: item.content, createdAt: item.createdAt });
    } else {
      const target = userSystem.getInstance(targetUserUuid);
      if (!target || target.permission < 1 || target.uuid === reporter.uuid) throw new Error("User not found");
      targetUserName = target.userName;
    }
    const category = String(raw?.category || "other").trim().slice(0, 40) || "other";
    const details = String(raw?.details || "").trim().slice(0, 1000);
    const duplicate = Array.from(this.reports.values()).find((item) => item.reporterUuid === reporter.uuid && item.targetType === targetType && item.targetId === targetId && item.status !== "rejected" && item.createdAt > Date.now() - 24 * 60 * 60 * 1000);
    if (duplicate) throw new Error("This content has already been reported");
    const item = Object.assign(new SocialReport(), { id: this.id(), reporterUuid: reporter.uuid, reporterName: reporter.userName, targetType, targetId, targetUserUuid, targetUserName, category, details, evidence, createdAt: Date.now() });
    this.reports.set(item.id, item);
    await Storage.getStorage().store("SocialReport", item.id, item);
    return item;
  }

  listOwnReports(userUuid: string) {
    return Array.from(this.reports.values()).filter((item) => item.reporterUuid === userUuid).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
  }

  listReports(status = "") {
    return Array.from(this.reports.values()).filter((item) => !status || item.status === status).sort((a, b) => b.createdAt - a.createdAt).slice(0, 500);
  }

  async resolveReport(reviewer: User, reportId: string, raw: any) {
    const item = this.reports.get(reportId);
    if (!item) throw new Error("Report not found");
    const target = userSystem.getInstance(item.targetUserUuid);
    if (target) this.assertCanModerateUser(reviewer, target);
    const status = raw?.status === "rejected" ? "rejected" : "resolved";
    item.status = status;
    item.reviewerUuid = reviewer.uuid;
    item.reviewerName = reviewer.userName;
    item.resolution = String(raw?.resolution || "").trim().slice(0, 1000);
    item.handledAt = Date.now();
    await Storage.getStorage().store("SocialReport", item.id, item);
    return item;
  }

  async createBan(operator: User, raw: any) {
    const userUuid = String(raw?.userUuid || "");
    const target = userSystem.getInstance(userUuid);
    if (!target || target.permission < 1) throw new Error("User not found");
    this.assertCanModerateUser(operator, target);
    if (await this.activeBan(userUuid)) throw new Error("This user is already suspended");
    const durationMs = Math.max(0, Math.min(Number(raw?.durationMs) || 0, 365 * 24 * 60 * 60 * 1000));
    const reason = String(raw?.reason || "").trim().slice(0, 1000);
    if (!reason) throw new Error("A suspension reason is required");
    const now = Date.now();
    const item = Object.assign(new SocialBan(), { id: this.id(), userUuid, userName: target.userName, reason, reportId: String(raw?.reportId || ""), expiresAt: durationMs ? now + durationMs : 0, operatorUuid: operator.uuid, operatorName: operator.userName, createdAt: now });
    this.bans.set(item.id, item);
    await Storage.getStorage().store("SocialBan", item.id, item);
    return item;
  }

  async listBans(activeOnly = false) {
    await Promise.all(Array.from(new Set(Array.from(this.bans.values()).map((item) => item.userUuid))).map((uuid) => this.activeBan(uuid)));
    return Array.from(this.bans.values()).filter((item) => !activeOnly || item.active).sort((a, b) => b.createdAt - a.createdAt).slice(0, 500);
  }

  async listModerationGroups(suspendedOnly = false) {
    await Promise.all(Array.from(this.groups.keys()).map((groupId) => this.activeGroupSuspension(groupId)));
    return Array.from(this.groups.values())
      .filter((group) => !suspendedOnly || Boolean(group.suspendedAt))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 500);
  }

  async suspendGroup(operator: User, groupId: string, raw: any) {
    const group = this.groups.get(groupId);
    if (!group) throw new Error("Group not found");
    if (await this.activeGroupSuspension(groupId)) throw new Error("This group is already suspended");
    const durationMs = Math.max(0, Math.min(Number(raw?.durationMs) || 0, 365 * 24 * 60 * 60 * 1000));
    const reason = String(raw?.reason || "").trim().slice(0, 1000);
    if (!reason) throw new Error("A suspension reason is required");
    const now = Date.now();
    group.suspendedAt = now;
    group.suspendedUntil = durationMs ? now + durationMs : 0;
    group.suspensionReason = reason;
    group.suspendedByUuid = operator.uuid;
    group.suspendedByName = operator.userName;
    group.updatedAt = now;
    await Storage.getStorage().store("SocialGroup", group.id, group);
    return group;
  }

  async liftGroupSuspension(groupId: string) {
    const group = this.groups.get(groupId);
    if (!group?.suspendedAt) throw new Error("Active group suspension not found");
    group.suspendedAt = 0;
    group.suspendedUntil = 0;
    group.suspensionReason = "";
    group.suspendedByUuid = "";
    group.suspendedByName = "";
    group.updatedAt = Date.now();
    await Storage.getStorage().store("SocialGroup", group.id, group);
    return group;
  }

  async liftBan(operator: User, banId: string) {
    const item = this.bans.get(banId);
    if (!item || !item.active) throw new Error("Active suspension not found");
    const target = userSystem.getInstance(item.userUuid);
    if (target) this.assertCanModerateUser(operator, target);
    item.active = false;
    item.liftedAt = Date.now();
    item.liftedByUuid = operator.uuid;
    await Promise.all([
      Storage.getStorage().store("SocialBan", item.id, item),
      this.closePendingAppealsForBan(item.id, operator)
    ]);
    return item;
  }

  async createAppeal(user: User, rawContent: unknown) {
    const ban = await this.activeBan(user.uuid);
    if (!ban) throw new Error("No active suspension to appeal");
    const pending = Array.from(this.appeals.values()).find((item) => item.banId === ban.id && item.status === "pending");
    if (pending) throw new Error("An appeal is already pending");
    const content = String(rawContent || "").trim().slice(0, 2000);
    if (!content) throw new Error("Appeal details are required");
    const item = Object.assign(new SocialAppeal(), { id: this.id(), banId: ban.id, userUuid: user.uuid, userName: user.userName, content, createdAt: Date.now() });
    this.appeals.set(item.id, item);
    await Storage.getStorage().store("SocialAppeal", item.id, item);
    return item;
  }

  listOwnAppeals(userUuid: string) {
    return Array.from(this.appeals.values()).filter((item) => item.userUuid === userUuid).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
  }

  listAppeals(status = "") {
    return Array.from(this.appeals.values()).filter((item) => !status || item.status === status).sort((a, b) => b.createdAt - a.createdAt).slice(0, 500);
  }

  async resolveAppeal(reviewer: User, appealId: string, raw: any) {
    const item = this.appeals.get(appealId);
    if (!item || item.status !== "pending") throw new Error("Pending appeal not found");
    const target = userSystem.getInstance(item.userUuid);
    if (target) this.assertCanModerateUser(reviewer, target);
    const approved = Boolean(raw?.approved);
    item.status = approved ? "approved" : "rejected";
    item.reviewerUuid = reviewer.uuid;
    item.reviewerName = reviewer.userName;
    item.response = String(raw?.response || "").trim().slice(0, 1000);
    item.handledAt = Date.now();
    await Storage.getStorage().store("SocialAppeal", item.id, item);
    if (approved) {
      const ban = this.bans.get(item.banId);
      if (ban?.active) await this.liftBan(reviewer, ban.id);
    }
    return item;
  }
}

export default new SocialService();

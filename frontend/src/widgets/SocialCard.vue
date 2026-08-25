<script setup lang="ts">
import { formatPeerFileSize, usePeerFileTransfer } from "@/hooks/usePeerFileTransfer";
import { t } from "@/lang/i18n";
import {
  createSocialFriendRequest,
  createSocialGroup,
  createSocialGroupJoinRequest,
  createSocialMoment,
  createSocialMomentReply,
  createSocialAppeal,
  createSocialReport,
  deleteSocialFriend,
  deleteSocialGroup,
  deleteSocialMedia,
  deleteSocialMoment,
  deleteSocialMomentReply,
  getSocialBootstrap,
  handleSocialFriendRequest,
  handleSocialGroupJoinRequest,
  leaveSocialGroup,
  listSocialMessages,
  recallSocialMessage,
  readSocialWarning,
  removeSocialGroupMember,
  searchSocialGroup,
  searchSocialUsers,
  sendSocialMessage,
  setSocialGroupAdministrator,
  syncSocialMessages,
  transferSocialGroup,
  updateSocialGroup,
  uploadSocialMedia,
  type SocialFriendRequest,
  type SocialGroup,
  type SocialGroupJoinRequest,
  type SocialGroupSearchResult,
  type SocialMessage,
  type SocialMessageKind,
  type SocialMoment,
  type SocialMomentReply,
  type SocialBan,
  type SocialAppeal,
  type SocialReport,
  type SocialWarning,
  type SocialUser
} from "@/services/apis/social";
import {
  clearLocalSocialMessages,
  exportLocalSocialMessages,
  listLocalSocialMessages,
  saveSocialMessages
} from "@/services/socialLocalStore";
import { useAppStateStore } from "@/stores/useAppStateStore";
import { reportErrorMsg } from "@/tools/validator";
import type { LayoutCard } from "@/types";
import {
  ArrowLeftOutlined,
  BellOutlined,
  CheckOutlined,
  CloseOutlined,
  CrownOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FileOutlined,
  GlobalOutlined,
  InfoCircleOutlined,
  LogoutOutlined,
  MessageOutlined,
  CommentOutlined,
  FlagOutlined,
  PaperClipOutlined,
  PictureOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SendOutlined,
  StopOutlined,
  TeamOutlined,
  UndoOutlined,
  UserAddOutlined,
  UserOutlined
} from "@ant-design/icons-vue";
import { message, Modal, type UploadProps } from "ant-design-vue";
import dayjs from "dayjs";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

defineProps<{ card: LayoutCard }>();
const { state } = useAppStateStore();
const activeSection = ref<"chat" | "contacts" | "moments">("chat");
const activeKind = ref<SocialMessageKind>("public");
const activeTarget = ref("");
const activeTitle = ref("");
const groups = ref<SocialGroup[]>([]);
const friends = ref<SocialUser[]>([]);
const friendRequests = ref<SocialFriendRequest[]>([]);
const groupJoinRequests = ref<SocialGroupJoinRequest[]>([]);
const moments = ref<SocialMoment[]>([]);
const messages = ref<SocialMessage[]>([]);
const userResults = ref<SocialUser[]>([]);
const selectedGroupMemberUuids = ref<string[]>([]);
const searchText = ref("");
const messageText = ref("");
const messageMediaUrls = ref<string[]>([]);
const messageMediaInput = ref<HTMLInputElement>();
const messageUploading = ref(false);
const momentText = ref("");
const momentImageUrls = ref<string[]>([]);
const momentUploading = ref(false);
const momentPublishing = ref(false);
const replyDrafts = ref<Record<string, string>>({});
const replySubmittingId = ref("");
const expandedReplyMomentIds = ref<Set<string>>(new Set());
const groupName = ref("");
const groupNumberSearch = ref("");
const groupSearchResult = ref<SocialGroupSearchResult>();
const friendRequestMessage = ref("");
const groupRequestMessage = ref("");
const contactTab = ref<"friends" | "groups">("friends");
const showAddFriendModal = ref(false);
const showJoinGroupModal = ref(false);
const showRequestsDrawer = ref(false);
const showGroupModal = ref(false);
const showGroupDetails = ref(false);
const mobileConversationOpen = ref(false);
const editingGroupId = ref("");
const sending = ref(false);
const groupSaving = ref(false);
const activeBan = ref<SocialBan | null>(null);
const ownReports = ref<SocialReport[]>([]);
const ownAppeals = ref<SocialAppeal[]>([]);
const socialWarnings = ref<SocialWarning[]>([]);
const showReportModal = ref(false);
const showAppealModal = ref(false);
const appealSubmitting = ref(false);
const reportTarget = ref<{ targetType: "message" | "moment" | "user"; targetId: string; targetUserUuid: string; targetName: string }>();
const reportForm = ref({ category: "abuse", details: "" });
const appealContent = ref("");
const recallWindow = ref(120000);
const maxPeerFileSize = ref(512 * 1024 * 1024);
const messagePane = ref<HTMLElement>();
let pollTimer: number | undefined;
let lastSyncAt = 0;
let polling = false;

const ownerUuid = computed(() => state.userInfo?.uuid || "");
const activeGroup = computed(() => groups.value.find((item) => item.id === activeTarget.value));
const activeGroupSuspended = computed(() => Boolean(activeKind.value === "group" && activeGroup.value?.suspendedAt));
const latestUnreadWarning = computed(() => socialWarnings.value.find((item) => !item.read));
const pendingAppeal = computed(() => activeBan.value
  ? ownAppeals.value.find((item) => item.banId === activeBan.value?.id && item.status === "pending")
  : undefined);
const incomingFriendRequests = computed(() => friendRequests.value.filter((item) => item.targetUuid === ownerUuid.value && item.status === "pending"));
const outgoingFriendRequests = computed(() => friendRequests.value.filter((item) => item.requesterUuid === ownerUuid.value && item.status === "pending"));
const manageableJoinRequests = computed(() => groupJoinRequests.value.filter((item) => item.requesterUuid !== ownerUuid.value && item.status === "pending"));
const pendingRequestCount = computed(() => incomingFriendRequests.value.length + manageableJoinRequests.value.length);
const currentConversationId = computed(() => {
  if (activeKind.value === "public") return "public";
  if (activeKind.value === "group") return `group_${activeTarget.value}`;
  return `private_${[ownerUuid.value, activeTarget.value].sort().join("_")}`;
});
const retentionLabel = computed(() => activeKind.value === "public" ? t("SOCIAL_RETENTION_PUBLIC") : t("SOCIAL_RETENTION_PRIVATE"));

function mergeMessages(local: SocialMessage[], remote: SocialMessage[]) {
  const map = new Map<string, SocialMessage>();
  [...local, ...remote].forEach((item) => map.set(item.id, item));
  return Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
}

async function loadBootstrap() {
  try {
    const result = await getSocialBootstrap().execute({ forceRequest: true });
    groups.value = result.value?.groups || [];
    friends.value = result.value?.friends || [];
    friendRequests.value = result.value?.friendRequests || [];
    groupJoinRequests.value = result.value?.groupJoinRequests || [];
    moments.value = result.value?.moments || [];
    recallWindow.value = result.value?.recallWindow || recallWindow.value;
    maxPeerFileSize.value = result.value?.peerFileTransfer?.maxFileSize || maxPeerFileSize.value;
    activeBan.value = result.value?.activeBan || null;
    ownReports.value = result.value?.reports || [];
    ownAppeals.value = result.value?.appeals || [];
    socialWarnings.value = result.value?.warnings || [];
  } catch (error: any) { reportErrorMsg(error); }
}

async function acknowledgeWarning() {
  const warning = latestUnreadWarning.value;
  if (!warning) return;
  try {
    await readSocialWarning(warning.id)().execute();
    warning.read = true;
  } catch (error: any) { reportErrorMsg(error); }
}

async function loadMessages(forceScroll = false) {
  if (!ownerUuid.value || (activeKind.value !== "public" && !activeTarget.value)) return;
  const pane = messagePane.value;
  const wasNearBottom = !pane || pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
  try {
    const [local, remote] = await Promise.all([
      listLocalSocialMessages(ownerUuid.value, currentConversationId.value),
      listSocialMessages().execute({ params: { kind: activeKind.value, target: activeTarget.value }, forceRequest: true })
    ]);
    const remoteMessages = remote.value || [];
    await saveSocialMessages(ownerUuid.value, remoteMessages);
    messages.value = mergeMessages(local, remoteMessages);
    await nextTick();
    if (messagePane.value && (forceScroll || wasNearBottom)) messagePane.value.scrollTop = messagePane.value.scrollHeight;
  } catch (error: any) { reportErrorMsg(error); }
}

const {
  fileInput: peerFileInput,
  openFilePicker: openPeerFilePicker,
  chooseFile: choosePeerFile,
  acceptTransfer: acceptPeerFile,
  declineTransfer: declinePeerFile,
  cancelTransfer: cancelPeerFile,
  downloadTransfer: downloadPeerFile,
  runtimeState: peerFileState,
  hasLocalFile: hasLocalPeerFile
} = usePeerFileTransfer({
  ownerUuid,
  activeKind,
  activeTarget,
  maxFileSize: maxPeerFileSize,
  isBlocked: () => Boolean(activeBan.value || activeGroupSuspended.value),
  onMessage: async (item) => saveSocialMessages(ownerUuid.value, [item]),
  refreshMessages: () => loadMessages()
});

function peerFileProgress(item: SocialMessage) {
  const state = peerFileState(item);
  return state?.totalBytes ? Math.min(100, Math.round(state.transferredBytes / state.totalBytes * 100)) : 0;
}

function peerFileStatusText(item: SocialMessage) {
  const transfer = item.fileTransfer;
  const runtime = peerFileState(item);
  if (!transfer || !runtime) return "";
  if (runtime.direction === "send" && !hasLocalPeerFile(transfer.id) && !["completed", "declined", "cancelled", "failed"].includes(runtime.status)) {
    return t("SOCIAL_P2P_FILE_REFERENCE_LOST");
  }
  if (runtime.status === "waiting") {
    if (runtime.direction === "send" && !hasLocalPeerFile(transfer.id)) return t("SOCIAL_P2P_FILE_REFERENCE_LOST");
    return runtime.direction === "send" ? t("SOCIAL_P2P_WAITING_RECIPIENT") : t("SOCIAL_P2P_INCOMING");
  }
  if (runtime.status === "connecting") return t("SOCIAL_P2P_CONNECTING");
  if (runtime.status === "transferring") return t("SOCIAL_P2P_TRANSFERRING", { progress: peerFileProgress(item), speed: formatPeerFileSize(runtime.speed) });
  if (runtime.status === "completed") return runtime.downloadUrl ? t("SOCIAL_P2P_READY_TO_DOWNLOAD") : t("SOCIAL_P2P_COMPLETED_NO_SERVER_COPY");
  if (runtime.status === "declined") return t("SOCIAL_P2P_DECLINED");
  if (runtime.status === "cancelled") return t("SOCIAL_P2P_CANCELLED");
  return runtime.error || t("SOCIAL_P2P_FAILED");
}

function isIncomingPeerOffer(item: SocialMessage) {
  return item.fileTransfer?.status === "offered" && item.recipientUuid === ownerUuid.value;
}

function canCancelPeerFile(item: SocialMessage) {
  return item.senderUuid === ownerUuid.value && Boolean(item.fileTransfer && ["offered", "accepted"].includes(item.fileTransfer.status));
}

async function syncOwnedMessages() {
  if (!ownerUuid.value) return;
  try {
    const result = await syncSocialMessages().execute({ params: { after: Math.max(0, lastSyncAt - 1) }, forceRequest: true });
    const incoming = result.value || [];
    if (!incoming.length) return;
    await saveSocialMessages(ownerUuid.value, incoming);
    lastSyncAt = Math.max(lastSyncAt, ...incoming.map((item) => Math.max(item.createdAt, item.updatedAt || 0, item.recalledAt || 0)));
  } catch (error: any) { reportErrorMsg(error); }
}

function selectPublic() {
  activeSection.value = "chat";
  activeKind.value = "public";
  activeTarget.value = "";
  activeTitle.value = t("SOCIAL_PUBLIC_CHAT");
  mobileConversationOpen.value = true;
}

function selectPrivate(user: SocialUser) {
  activeSection.value = "chat";
  activeKind.value = "private";
  activeTarget.value = user.uuid;
  activeTitle.value = user.userName;
  mobileConversationOpen.value = true;
}

function selectGroup(group: SocialGroup) {
  activeSection.value = "chat";
  activeKind.value = "group";
  activeTarget.value = group.id;
  activeTitle.value = group.name;
  showGroupDetails.value = false;
  mobileConversationOpen.value = true;
}

function closeMobileConversation() {
  mobileConversationOpen.value = false;
}

async function sendMessage() {
  if (activeBan.value) return message.warning("当前账号的社交功能已被暂停");
  if (activeGroupSuspended.value) return message.warning("该群聊已被平台暂停，暂时无法发言");
  const content = messageText.value.trim();
  if ((!content && !messageMediaUrls.value.length) || sending.value || messageUploading.value) return;
  sending.value = true;
  try {
    const result = await sendSocialMessage().execute({ data: { kind: activeKind.value, target: activeTarget.value, content, mediaUrls: messageMediaUrls.value } });
    if (result.value) await saveSocialMessages(ownerUuid.value, [result.value]);
    messageText.value = "";
    messageMediaUrls.value = [];
    await loadMessages(true);
  } catch (error: any) { reportErrorMsg(error); }
  finally { sending.value = false; }
}

function isVideoUrl(url: string) {
  return /\.(?:mp4|webm)$/i.test(url);
}

function openMessageMediaPicker() {
  if (!activeBan.value && !messageUploading.value && messageMediaUrls.value.length < 9) messageMediaInput.value?.click();
}

async function uploadMessageMedia(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = "";
  if (!files.length || activeBan.value || messageUploading.value) return;
  if (messageMediaUrls.value.length + files.length > 9) {
    message.warning(t("SOCIAL_MEDIA_LIMIT"));
    return;
  }
  const supportedTypes = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "video/mp4", "video/webm"]);
  for (const file of files) {
    if (!supportedTypes.has(file.type)) {
      message.warning(t("SOCIAL_MEDIA_TYPE_INVALID"));
      return;
    }
    const sizeLimit = file.type.startsWith("video/") ? 50 * 1024 * 1024 : 5 * 1024 * 1024;
    if (file.size > sizeLimit) {
      message.warning(t(file.type.startsWith("video/") ? "SOCIAL_VIDEO_SIZE_INVALID" : "SOCIAL_IMAGE_SIZE_INVALID"));
      return;
    }
  }
  messageUploading.value = true;
  try {
    for (const file of files) {
      const data = new FormData();
      data.append("file", file);
      const result = await uploadSocialMedia().execute({ data });
      if (result.value) messageMediaUrls.value = [...messageMediaUrls.value, result.value];
    }
  } catch (error: any) { reportErrorMsg(error); }
  finally { messageUploading.value = false; }
}

async function removeMessageMedia(url: string) {
  try {
    await deleteSocialMedia().execute({ data: { url } });
    messageMediaUrls.value = messageMediaUrls.value.filter((item) => item !== url);
  } catch (error: any) { reportErrorMsg(error); }
}

function canRecall(item: SocialMessage) {
  if (item.recalledAt) return false;
  if (item.kind === "group" && activeGroup.value && (activeGroup.value.ownerUuid === ownerUuid.value || activeGroup.value.administratorUuids.includes(ownerUuid.value))) return true;
  return item.senderUuid === ownerUuid.value && Date.now() - item.createdAt <= recallWindow.value;
}

function recallNotice(item: SocialMessage) {
  if (item.recalledByUuid && item.recalledByUuid !== item.senderUuid) return t("SOCIAL_MESSAGE_RECALLED_BY_ADMIN");
  const name = item.senderUuid === ownerUuid.value ? t("SOCIAL_YOU") : item.senderName;
  return t("SOCIAL_MESSAGE_RECALLED_BY", { name });
}

async function recallMessage(item: SocialMessage) {
  try {
    const result = await recallSocialMessage(item.id)().execute();
    if (result.value) await saveSocialMessages(ownerUuid.value, [result.value]);
    await loadMessages();
  } catch (error: any) { reportErrorMsg(error); }
}

async function searchUsers() {
  if (!searchText.value.trim()) return (userResults.value = []);
  try {
    const result = await searchSocialUsers().execute({ params: { query: searchText.value.trim() }, forceRequest: true });
    userResults.value = (result.value || []).filter((item) => !friends.value.some((friend) => friend.uuid === item.uuid));
  } catch (error: any) { reportErrorMsg(error); }
}

async function addFriend(user: SocialUser) {
  try {
    await createSocialFriendRequest().execute({ data: { targetUuid: user.uuid, message: friendRequestMessage.value.trim() } });
    friendRequestMessage.value = "";
    searchText.value = "";
    userResults.value = [];
    showAddFriendModal.value = false;
    message.success(t("SOCIAL_FRIEND_REQUEST_SENT"));
    await loadBootstrap();
  } catch (error: any) { reportErrorMsg(error); }
}

async function handleFriendRequest(item: SocialFriendRequest, accept: boolean) {
  try {
    await handleSocialFriendRequest(item.id)().execute({ data: { accept } });
    await loadBootstrap();
  } catch (error: any) { reportErrorMsg(error); }
}

function removeFriend(friend: SocialUser) {
  Modal.confirm({ title: t("SOCIAL_DELETE_FRIEND"), async onOk() {
    await deleteSocialFriend(friend.uuid)().execute();
    await loadBootstrap();
    if (activeKind.value === "private" && activeTarget.value === friend.uuid) selectPublic();
  }});
}

async function findGroup() {
  groupSearchResult.value = undefined;
  if (!/^\d{8}$/.test(groupNumberSearch.value.trim())) return message.warning(t("SOCIAL_GROUP_NUMBER_INVALID"));
  try {
    const result = await searchSocialGroup().execute({ params: { groupNumber: groupNumberSearch.value.trim() }, forceRequest: true });
    groupSearchResult.value = result.value || undefined;
    if (!result.value) message.warning(t("SOCIAL_GROUP_NOT_FOUND"));
  } catch (error: any) { reportErrorMsg(error); }
}

async function requestJoinGroup() {
  if (!groupSearchResult.value) return;
  try {
    await createSocialGroupJoinRequest().execute({ data: { groupNumber: groupSearchResult.value.groupNumber, message: groupRequestMessage.value.trim() } });
    groupRequestMessage.value = "";
    groupNumberSearch.value = "";
    groupSearchResult.value = undefined;
    showJoinGroupModal.value = false;
    message.success(t("SOCIAL_JOIN_REQUEST_SENT"));
    await loadBootstrap();
  } catch (error: any) { reportErrorMsg(error); }
}

async function handleJoinRequest(item: SocialGroupJoinRequest, accept: boolean) {
  try {
    await handleSocialGroupJoinRequest(item.id)().execute({ data: { accept } });
    await loadBootstrap();
  } catch (error: any) { reportErrorMsg(error); }
}

function openCreateGroup() {
  editingGroupId.value = "";
  groupName.value = "";
  selectedGroupMemberUuids.value = [];
  showGroupModal.value = true;
}

function openAddFriend() {
  searchText.value = "";
  friendRequestMessage.value = "";
  userResults.value = [];
  showAddFriendModal.value = true;
}

function openJoinGroup() {
  groupNumberSearch.value = "";
  groupRequestMessage.value = "";
  groupSearchResult.value = undefined;
  showJoinGroupModal.value = true;
}

function openEditGroup(group: SocialGroup) {
  editingGroupId.value = group.id;
  groupName.value = group.name;
  selectedGroupMemberUuids.value = group.memberUuids.filter((uuid) => uuid !== ownerUuid.value);
  showGroupModal.value = true;
}

function toggleGroupMember(uuid: string, checked: boolean) {
  const selected = new Set(selectedGroupMemberUuids.value);
  checked ? selected.add(uuid) : selected.delete(uuid);
  selectedGroupMemberUuids.value = Array.from(selected);
}

async function saveGroup() {
  if (!groupName.value.trim()) return message.warning(t("SOCIAL_GROUP_REQUIRED"));
  if (!selectedGroupMemberUuids.value.length) return message.warning(t("SOCIAL_INITIAL_MEMBERS"));
  groupSaving.value = true;
  try {
    const data = { name: groupName.value.trim(), memberUuids: selectedGroupMemberUuids.value };
    const result = editingGroupId.value
      ? await updateSocialGroup(editingGroupId.value)().execute({ data })
      : await createSocialGroup().execute({ data });
    showGroupModal.value = false;
    await loadBootstrap();
    const savedGroup = groups.value.find((item) => item.id === result.value?.id);
    if (savedGroup) selectGroup(savedGroup);
  } catch (error: any) { reportErrorMsg(error); }
  finally { groupSaving.value = false; }
}

async function setAdministrator(group: SocialGroup, member: SocialUser, enabled: boolean) {
  try {
    await setSocialGroupAdministrator(group.id, member.uuid)().execute({ data: { enabled } });
    await loadBootstrap();
  } catch (error: any) { reportErrorMsg(error); }
}

function removeMember(group: SocialGroup, member: SocialUser) {
  Modal.confirm({ title: t("SOCIAL_REMOVE_GROUP_MEMBER"), async onOk() {
    await removeSocialGroupMember(group.id, member.uuid)().execute();
    await loadBootstrap();
  }});
}

function transferGroupOwner(group: SocialGroup, member: SocialUser) {
  Modal.confirm({ title: t("SOCIAL_TRANSFER_OWNER"), content: t("SOCIAL_TRANSFER_OWNER_CONFIRM", { name: member.userName }), async onOk() {
    await transferSocialGroup(group.id)().execute({ data: { targetUuid: member.uuid } });
    await loadBootstrap();
  }});
}

function leaveGroup(group: SocialGroup) {
  Modal.confirm({ title: t("SOCIAL_LEAVE_GROUP"), async onOk() {
    await leaveSocialGroup(group.id)().execute();
    await loadBootstrap();
    selectPublic();
  }});
}

function deleteGroup(group: SocialGroup) {
  Modal.confirm({ title: t("SOCIAL_DELETE_GROUP"), content: t("SOCIAL_DELETE_GROUP_CONFIRM"), async onOk() {
    await deleteSocialGroup(group.id)().execute();
    await loadBootstrap();
    selectPublic();
  }});
}

async function publishMoment() {
  if (activeBan.value) return message.warning(t("SOCIAL_ACCOUNT_SUSPENDED"));
  if (!momentText.value.trim() && !momentImageUrls.value.length) return;
  if (momentPublishing.value || momentUploading.value) return;
  momentPublishing.value = true;
  try {
    await createSocialMoment().execute({ data: { content: momentText.value.trim(), imageUrls: momentImageUrls.value } });
    momentText.value = "";
    momentImageUrls.value = [];
    await loadBootstrap();
  } catch (error: any) { reportErrorMsg(error); }
  finally { momentPublishing.value = false; }
}

const beforeMomentImageUpload: UploadProps["beforeUpload"] = async (file) => {
  if (activeBan.value || momentUploading.value) return false;
  if (momentImageUrls.value.length >= 9) {
    message.warning(t("SOCIAL_IMAGE_LIMIT"));
    return false;
  }
  if (!file.type.startsWith("image/")) {
    message.warning(t("SOCIAL_IMAGE_TYPE_INVALID"));
    return false;
  }
  if (file.size > 5 * 1024 * 1024) {
    message.warning(t("SOCIAL_IMAGE_SIZE_INVALID"));
    return false;
  }
  momentUploading.value = true;
  try {
    const data = new FormData();
    data.append("file", file);
    const result = await uploadSocialMedia().execute({ data });
    if (result.value) momentImageUrls.value = [...momentImageUrls.value, result.value];
  } catch (error: any) { reportErrorMsg(error); }
  finally { momentUploading.value = false; }
  return false;
};

async function removeMomentImage(url: string) {
  try {
    await deleteSocialMedia().execute({ data: { url } });
    momentImageUrls.value = momentImageUrls.value.filter((item) => item !== url);
  } catch (error: any) { reportErrorMsg(error); }
}

function toggleMomentReplies(momentId: string) {
  const next = new Set(expandedReplyMomentIds.value);
  next.has(momentId) ? next.delete(momentId) : next.add(momentId);
  expandedReplyMomentIds.value = next;
}

async function submitMomentReply(moment: SocialMoment) {
  const content = String(replyDrafts.value[moment.id] || "").trim();
  if (!content || replySubmittingId.value) return;
  replySubmittingId.value = moment.id;
  try {
    await createSocialMomentReply(moment.id)().execute({ data: { content } });
    replyDrafts.value = { ...replyDrafts.value, [moment.id]: "" };
    expandedReplyMomentIds.value = new Set([...expandedReplyMomentIds.value, moment.id]);
    await loadBootstrap();
  } catch (error: any) { reportErrorMsg(error); }
  finally { replySubmittingId.value = ""; }
}

function removeMomentReply(moment: SocialMoment, reply: SocialMomentReply) {
  Modal.confirm({ title: t("SOCIAL_DELETE_REPLY"), async onOk() {
    await deleteSocialMomentReply(moment.id, reply.id)().execute();
    await loadBootstrap();
  }});
}

function openReport(targetType: "message" | "moment" | "user", targetId: string, targetUserUuid: string, targetName: string) {
  reportTarget.value = { targetType, targetId, targetUserUuid, targetName };
  reportForm.value = { category: "abuse", details: "" };
  showReportModal.value = true;
}

async function submitReport() {
  if (!reportTarget.value) return;
  try {
    await createSocialReport().execute({ data: { ...reportTarget.value, ...reportForm.value } });
    showReportModal.value = false;
    message.success("举报已提交，管理员会在审核后处理");
    await loadBootstrap();
  } catch (error: any) { reportErrorMsg(error); }
}

async function submitAppeal() {
  if (!activeBan.value) {
    showAppealModal.value = false;
    appealContent.value = "";
    return message.info(t("SOCIAL_APPEAL_NO_ACTIVE_BAN"));
  }
  if (pendingAppeal.value) return message.warning(t("SOCIAL_APPEAL_PENDING"));
  if (!appealContent.value.trim()) return message.warning(t("SOCIAL_APPEAL_DETAILS_REQUIRED"));
  appealSubmitting.value = true;
  try {
    await createSocialAppeal().execute({ data: { content: appealContent.value.trim() } });
    showAppealModal.value = false;
    appealContent.value = "";
    message.success(t("SOCIAL_APPEAL_SUBMITTED"));
    await loadBootstrap();
  } catch (error: any) { reportErrorMsg(error); }
  finally { appealSubmitting.value = false; }
}

function removeMoment(item: SocialMoment) {
  Modal.confirm({ title: t("SOCIAL_DELETE_MOMENT"), async onOk() {
    await deleteSocialMoment(item.id)().execute();
    await loadBootstrap();
  }});
}

async function exportHistory() {
  const content = await exportLocalSocialMessages(ownerUuid.value);
  const url = URL.createObjectURL(new Blob([content], { type: "application/json;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `mcsm-social-${state.userInfo?.userName || "user"}-${dayjs().format("YYYYMMDD-HHmmss")}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function clearHistory() {
  Modal.confirm({ title: t("SOCIAL_CLEAR_HISTORY"), content: t("SOCIAL_CLEAR_HISTORY_CONFIRM"), async onOk() {
    await clearLocalSocialMessages(ownerUuid.value, currentConversationId.value);
    await loadMessages();
  }});
}

watch([activeKind, activeTarget], () => loadMessages(true));
watch(activeBan, (ban) => {
  if (ban) return;
  showAppealModal.value = false;
  appealContent.value = "";
});
onMounted(async () => {
  selectPublic();
  mobileConversationOpen.value = false;
  await syncOwnedMessages();
  await loadBootstrap();
  await loadMessages(true);
  pollTimer = window.setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      await syncOwnedMessages();
      await loadBootstrap();
      if (activeSection.value === "chat") await loadMessages();
    } finally { polling = false; }
  }, 5000);
});
onBeforeUnmount(() => pollTimer && clearInterval(pollTimer));
</script>

<template>
  <CardPanel :padding="false"><template #body><section class="social-shell">
    <header class="social-head"><div><span class="eyebrow">MCSManager Social</span><h2>{{ t("SOCIAL_TITLE") }}</h2><p>{{ t("SOCIAL_SUBTITLE") }}</p></div><a-segmented v-model:value="activeSection" :options="[{ label: t('SOCIAL_CHAT'), value: 'chat' }, { label: t('SOCIAL_CONTACTS'), value: 'contacts' }, { label: t('SOCIAL_MOMENTS'), value: 'moments' }]" /></header>
    <a-alert v-if="activeBan" class="ban-alert" type="warning" show-icon>
      <template #message>社交功能已暂停</template>
      <template #description><span>{{ activeBan.reason }}<template v-if="activeBan.expiresAt">，至 {{ dayjs(activeBan.expiresAt).format('YYYY-MM-DD HH:mm') }}</template><template v-else>，永久有效</template></span><a-button type="link" :disabled="Boolean(pendingAppeal)" @click="showAppealModal = true">{{ pendingAppeal ? t("SOCIAL_APPEAL_PENDING") : t("SOCIAL_APPEAL_SUBMIT") }}</a-button></template>
    </a-alert>
    <a-alert v-if="latestUnreadWarning" class="ban-alert" type="error" show-icon>
      <template #message>{{ latestUnreadWarning.title }}</template>
      <template #description><span>{{ latestUnreadWarning.content }}</span><a-button type="link" @click="acknowledgeWarning">我已知晓</a-button></template>
    </a-alert>
    <a-alert v-if="activeGroupSuspended" class="ban-alert" type="warning" show-icon message="该群聊已被平台暂停">
      <template #description>{{ activeGroup?.suspensionReason }}<template v-if="activeGroup?.suspendedUntil">，至 {{ dayjs(activeGroup.suspendedUntil).format('YYYY-MM-DD HH:mm') }}</template><template v-else>，永久有效</template></template>
    </a-alert>

    <div v-if="activeSection === 'chat'" class="chat-workspace" :class="{ 'mobile-chat-open': mobileConversationOpen }">
      <aside class="conversation-panel surface">
        <button class="conversation" :class="{ active: activeKind === 'public' }" @click="selectPublic"><span class="avatar"><GlobalOutlined /></span><span><strong>{{ t("SOCIAL_PUBLIC_CHAT") }}</strong><small>{{ t("SOCIAL_PUBLIC_HINT") }}</small></span></button>
        <div class="section-title-row"><span class="section-label">{{ t("SOCIAL_FRIENDS") }}</span><span class="section-actions"><a-tooltip :title="t('SOCIAL_FRIEND_REQUESTS')"><a-badge :dot="pendingRequestCount > 0"><a-button type="text" size="small" @click="showRequestsDrawer = true"><BellOutlined /></a-button></a-badge></a-tooltip><a-tooltip :title="t('SOCIAL_ADD_FRIEND')"><a-button type="text" size="small" @click="openAddFriend"><UserAddOutlined /></a-button></a-tooltip></span></div>
        <button v-for="friend in friends" :key="friend.uuid" class="conversation" :class="{ active: activeKind === 'private' && activeTarget === friend.uuid }" @click="selectPrivate(friend)"><span class="avatar"><UserOutlined /></span><span><strong>{{ friend.userName }}</strong><small>{{ t("SOCIAL_PRIVATE_CHAT") }}</small></span></button>
        <a-empty v-if="!friends.length" :description="t('SOCIAL_NO_FRIENDS')" />
        <div class="section-title-row"><span class="section-label">{{ t("SOCIAL_GROUP_CHAT") }}</span><span class="section-actions"><a-tooltip :title="t('SOCIAL_FIND_GROUP')"><a-button type="text" size="small" @click="openJoinGroup"><SearchOutlined /></a-button></a-tooltip><a-tooltip :title="t('SOCIAL_CREATE_GROUP')"><a-button type="text" size="small" @click="openCreateGroup"><PlusOutlined /></a-button></a-tooltip></span></div>
        <button v-for="group in groups" :key="group.id" class="conversation" :class="{ active: activeKind === 'group' && activeTarget === group.id }" @click="selectGroup(group)"><span class="avatar"><TeamOutlined /></span><span><strong>{{ group.name }} <a-tag v-if="group.suspendedAt" color="red">已封群</a-tag></strong><small>{{ group.groupNumber }} · {{ t("SOCIAL_MEMBER_COUNT", { count: group.memberUuids.length }) }}</small></span></button>
        <a-empty v-if="!groups.length" :description="t('SOCIAL_NO_GROUPS')" />
      </aside>

      <main class="message-panel surface">
        <input ref="peerFileInput" class="media-file-input" type="file" @change="choosePeerFile" />
        <a-tooltip :title="t('SOCIAL_P2P_SEND_FILE')"><a-button v-if="activeKind === 'private'" class="peer-file-head-button" type="text" :disabled="Boolean(activeBan) || !activeTarget" @click="openPeerFilePicker"><FileOutlined /></a-button></a-tooltip>
        <div class="message-head"><a-button class="mobile-conversation-back" type="text" :title="t('SOCIAL_BACK_TO_CONVERSATIONS')" @click="closeMobileConversation"><ArrowLeftOutlined /></a-button><div class="message-title"><strong>{{ activeTitle }}</strong><small>{{ retentionLabel }}</small></div><span class="message-tools"><a-button v-if="activeGroup" class="compact-group-details" type="text" :title="t('SOCIAL_GROUP_DETAILS')" @click="showGroupDetails = true"><InfoCircleOutlined /></a-button><a-button type="text" :title="t('SOCIAL_REFRESH')" @click="loadMessages()"><ReloadOutlined /></a-button></span></div>
        <div ref="messagePane" class="message-list"><a-empty v-if="!messages.length" :description="t('SOCIAL_NO_MESSAGES')" /><template v-for="item in messages" :key="item.id"><div v-if="item.recalledAt" class="recall-notice"><span>{{ recallNotice(item) }}</span></div><div v-else class="message-row" :class="{ mine: item.senderUuid === ownerUuid }"><div class="avatar">{{ item.senderName.slice(0, 1).toUpperCase() }}</div><div class="message-content"><div class="bubble"><div class="message-meta"><strong>{{ item.senderName }}</strong><time>{{ dayjs(item.createdAt).format('HH:mm') }}</time></div><div v-if="item.mediaUrls?.length" class="message-media-grid" :class="`media-count-${Math.min(item.mediaUrls.length, 4)}`"><template v-for="url in item.mediaUrls" :key="url"><video v-if="isVideoUrl(url)" :src="url" controls preload="metadata" playsinline :aria-label="t('SOCIAL_CHAT_VIDEO')" /><a-image v-else :src="url" :alt="t('SOCIAL_CHAT_IMAGE')" /></template></div><div v-if="item.fileTransfer" class="peer-file-row"><span class="peer-file-icon"><FileOutlined /></span><span class="peer-file-copy"><strong :title="item.fileTransfer.fileName">{{ item.fileTransfer.fileName }}</strong><small>{{ formatPeerFileSize(item.fileTransfer.fileSize) }} · {{ peerFileStatusText(item) }}</small><a-progress v-if="['connecting', 'transferring'].includes(peerFileState(item)?.status || '')" :percent="peerFileProgress(item)" :show-info="false" size="small" /></span><span class="peer-file-actions"><a-tooltip v-if="isIncomingPeerOffer(item)" :title="t('SOCIAL_P2P_ACCEPT')"><a-button type="primary" size="small" shape="circle" @click="acceptPeerFile(item)"><CheckOutlined /></a-button></a-tooltip><a-tooltip v-if="isIncomingPeerOffer(item)" :title="t('SOCIAL_P2P_DECLINE')"><a-button danger size="small" shape="circle" @click="declinePeerFile(item)"><CloseOutlined /></a-button></a-tooltip><a-tooltip v-if="canCancelPeerFile(item)" :title="t('SOCIAL_P2P_CANCEL')"><a-button danger size="small" shape="circle" @click="cancelPeerFile(item)"><StopOutlined /></a-button></a-tooltip><a-tooltip v-if="peerFileState(item)?.downloadUrl" :title="t('SOCIAL_P2P_DOWNLOAD')"><a-button type="primary" size="small" shape="circle" @click="downloadPeerFile(item)"><DownloadOutlined /></a-button></a-tooltip></span></div><p v-if="item.content">{{ item.content }}</p></div><div class="message-actions"><a-button v-if="canRecall(item)" class="recall-action" type="text" size="small" :title="t('SOCIAL_RECALL')" @click="recallMessage(item)"><UndoOutlined /></a-button><a-button v-if="item.senderUuid !== ownerUuid" class="recall-action" type="text" size="small" :title="t('SOCIAL_REPORT_MESSAGE')" @click="openReport('message', item.id, item.senderUuid, item.senderName)"><FlagOutlined /></a-button></div></div></div></template></div>
        <div class="composer"><input ref="messageMediaInput" class="media-file-input" type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm" multiple @change="uploadMessageMedia" /><div v-if="messageMediaUrls.length" class="composer-media"><div v-for="url in messageMediaUrls" :key="url" class="composer-media-item"><video v-if="isVideoUrl(url)" :src="url" preload="metadata" muted playsinline /><img v-else :src="url" :alt="t('SOCIAL_CHAT_IMAGE')" /><span v-if="isVideoUrl(url)" class="media-type">{{ t("SOCIAL_VIDEO") }}</span><a-button class="remove-media" type="primary" danger shape="circle" size="small" :title="t('SOCIAL_REMOVE_ATTACHMENT')" @click="removeMessageMedia(url)"><CloseOutlined /></a-button></div></div><div class="composer-controls"><a-tooltip :title="t('SOCIAL_ADD_MEDIA')"><a-button class="media-button" :loading="messageUploading" :disabled="Boolean(activeBan) || activeGroupSuspended || messageMediaUrls.length >= 9" @click="openMessageMediaPicker"><PaperClipOutlined /></a-button></a-tooltip><a-textarea v-model:value="messageText" :disabled="Boolean(activeBan) || activeGroupSuspended" :auto-size="{ minRows: 1, maxRows: 4 }" :maxlength="2000" :placeholder="activeBan ? t('SOCIAL_ACCOUNT_SUSPENDED') : activeGroupSuspended ? '该群聊已被平台暂停' : t('SOCIAL_MESSAGE_PLACEHOLDER')" @keydown.ctrl.enter.prevent="sendMessage" /><a-button type="primary" :loading="sending" :disabled="Boolean(activeBan) || activeGroupSuspended || messageUploading || (!messageText.trim() && !messageMediaUrls.length) || (activeKind !== 'public' && !activeTarget)" @click="sendMessage"><template #icon><SendOutlined /></template>{{ t("SOCIAL_SEND") }}</a-button></div></div>
      </main>

      <aside class="detail-panel surface">
        <template v-if="activeGroup"><div class="group-identity"><div class="history-icon"><TeamOutlined /></div><h3>{{ activeGroup.name }}</h3><code>{{ activeGroup.groupNumber }}</code><p>{{ t("SOCIAL_GROUP_NUMBER_HINT") }}</p></div><div class="member-list"><div v-for="member in activeGroup.members" :key="member.uuid" class="member"><div class="avatar">{{ member.userName.slice(0,1).toUpperCase() }}</div><span>{{ member.userName }}<small v-if="member.uuid === activeGroup.ownerUuid"><CrownOutlined /> {{ t("SOCIAL_OWNER") }}</small><small v-else-if="activeGroup.administratorUuids.includes(member.uuid)"><SafetyCertificateOutlined /> {{ t("SOCIAL_ADMINISTRATOR") }}</small></span><a-dropdown v-if="member.uuid !== ownerUuid && (activeGroup.ownerUuid === ownerUuid || (activeGroup.administratorUuids.includes(ownerUuid) && !activeGroup.administratorUuids.includes(member.uuid)))"><a-button type="text">•••</a-button><template #overlay><a-menu><a-menu-item v-if="activeGroup.ownerUuid === ownerUuid" @click="setAdministrator(activeGroup, member, !activeGroup.administratorUuids.includes(member.uuid))">{{ activeGroup.administratorUuids.includes(member.uuid) ? t("SOCIAL_REMOVE_ADMIN") : t("SOCIAL_SET_ADMIN") }}</a-menu-item><a-menu-item v-if="activeGroup.ownerUuid === ownerUuid" @click="transferGroupOwner(activeGroup, member)">{{ t("SOCIAL_TRANSFER_OWNER_ACTION") }}</a-menu-item><a-menu-item danger @click="removeMember(activeGroup, member)">{{ t("SOCIAL_REMOVE_MEMBER_ACTION") }}</a-menu-item></a-menu></template></a-dropdown></div></div><div class="group-actions"><a-button v-if="activeGroup.ownerUuid === ownerUuid" block @click="openEditGroup(activeGroup)"><EditOutlined /> {{ t("SOCIAL_EDIT_GROUP") }}</a-button><a-button v-if="activeGroup.ownerUuid === ownerUuid" block danger @click="deleteGroup(activeGroup)"><DeleteOutlined /> {{ t("SOCIAL_DELETE_GROUP_ACTION") }}</a-button><a-button v-else block danger @click="leaveGroup(activeGroup)"><LogoutOutlined /> {{ t("SOCIAL_LEAVE_GROUP_ACTION") }}</a-button></div></template>
        <template v-else><div class="history-icon"><MessageOutlined /></div><h3>{{ t("SOCIAL_LOCAL_HISTORY") }}</h3><p>{{ t("SOCIAL_LOCAL_HISTORY_HINT") }}</p><a-button block @click="exportHistory"><DownloadOutlined /> {{ t("SOCIAL_EXPORT_HISTORY") }}</a-button><a-button block danger @click="clearHistory"><DeleteOutlined /> {{ t("SOCIAL_CLEAR_CURRENT") }}</a-button></template>
      </aside>
    </div>

    <div v-else-if="activeSection === 'contacts'" class="contact-directory surface">
      <div class="directory-head"><div><span class="eyebrow">{{ t("SOCIAL_CONTACTS") }}</span><h3>{{ contactTab === 'friends' ? t("SOCIAL_FRIENDS") : t("SOCIAL_GROUP_CHAT") }}</h3></div><div class="directory-actions"><a-tooltip :title="t('SOCIAL_FRIEND_REQUESTS')"><a-badge :count="pendingRequestCount" :overflow-count="99"><a-button @click="showRequestsDrawer = true"><BellOutlined /></a-button></a-badge></a-tooltip><a-tooltip :title="t('SOCIAL_ADD_FRIEND')"><a-button @click="openAddFriend"><UserAddOutlined /></a-button></a-tooltip><a-tooltip :title="t('SOCIAL_FIND_GROUP')"><a-button @click="openJoinGroup"><SearchOutlined /></a-button></a-tooltip><a-tooltip :title="t('SOCIAL_CREATE_GROUP')"><a-button type="primary" @click="openCreateGroup"><PlusOutlined /></a-button></a-tooltip></div></div>
      <a-tabs v-model:active-key="contactTab" class="directory-tabs">
        <a-tab-pane key="friends" :tab="`${t('SOCIAL_FRIENDS')} ${friends.length}`">
          <div class="directory-list"><div v-for="friend in friends" :key="friend.uuid" class="directory-row directory-row-clickable" role="button" tabindex="0" :aria-label="t('SOCIAL_OPEN_PRIVATE_CHAT', { name: friend.userName })" @click="selectPrivate(friend)" @keydown.enter.prevent="selectPrivate(friend)"><span class="avatar">{{ friend.userName.slice(0,1).toUpperCase() }}</span><span class="directory-copy"><strong>{{ friend.userName }}</strong><small>{{ t("SOCIAL_OPEN_PRIVATE_CHAT_HINT") }}</small></span><a-dropdown><a-button type="text" class="directory-more" :title="t('SOCIAL_MORE_ACTIONS')" @click.stop>•••</a-button><template #overlay><a-menu><a-menu-item @click="selectPrivate(friend)">{{ t("SOCIAL_CHAT") }}</a-menu-item><a-menu-item danger @click="removeFriend(friend)">{{ t("SOCIAL_DELETE_FRIEND") }}</a-menu-item></a-menu></template></a-dropdown></div></div>
          <a-empty v-if="!friends.length" :description="t('SOCIAL_NO_FRIENDS')"><a-button type="primary" @click="openAddFriend"><UserAddOutlined /> {{ t("SOCIAL_ADD_FRIEND") }}</a-button></a-empty>
        </a-tab-pane>
        <a-tab-pane key="groups" :tab="`${t('SOCIAL_GROUP_CHAT')} ${groups.length}`">
          <div class="directory-list"><button v-for="group in groups" :key="group.id" class="directory-row" @click="selectGroup(group)"><span class="avatar"><TeamOutlined /></span><span class="directory-copy"><strong>{{ group.name }}</strong><small>{{ group.groupNumber }} · {{ t("SOCIAL_MEMBER_COUNT", { count: group.memberUuids.length }) }}</small></span><MessageOutlined /></button></div>
          <a-empty v-if="!groups.length" :description="t('SOCIAL_NO_GROUPS')"><a-space><a-button @click="openJoinGroup"><SearchOutlined /> {{ t("SOCIAL_FIND_GROUP") }}</a-button><a-button type="primary" @click="openCreateGroup"><PlusOutlined /> {{ t("SOCIAL_CREATE_GROUP") }}</a-button></a-space></a-empty>
        </a-tab-pane>
      </a-tabs>
    </div>

    <div v-else class="moments-layout">
      <section class="moment-compose surface">
        <h3>{{ t("SOCIAL_SHARE_MOMENT") }}</h3>
        <a-textarea v-model:value="momentText" :disabled="Boolean(activeBan)" :rows="4" :maxlength="2000" show-count :placeholder="activeBan ? t('SOCIAL_MOMENT_DISABLED') : t('SOCIAL_MOMENT_PLACEHOLDER')" />
        <div v-if="momentImageUrls.length" class="moment-image-grid compose-image-grid">
          <div v-for="url in momentImageUrls" :key="url" class="moment-image-item">
            <img :src="url" :alt="t('SOCIAL_MOMENT_IMAGE')" />
            <a-button class="remove-image" type="primary" danger shape="circle" size="small" :title="t('SOCIAL_REMOVE_IMAGE')" @click="removeMomentImage(url)"><CloseOutlined /></a-button>
          </div>
        </div>
        <div class="moment-compose-actions">
          <a-upload accept="image/jpeg,image/png,image/gif,image/webp" :show-upload-list="false" :before-upload="beforeMomentImageUpload">
            <a-button :loading="momentUploading" :disabled="Boolean(activeBan) || momentImageUrls.length >= 9"><PictureOutlined /> {{ t("SOCIAL_ADD_IMAGES") }} <span class="image-count">{{ momentImageUrls.length }}/9</span></a-button>
          </a-upload>
          <a-button type="primary" :loading="momentPublishing" :disabled="Boolean(activeBan) || momentUploading || (!momentText.trim() && !momentImageUrls.length)" @click="publishMoment"><SendOutlined /> {{ t("SOCIAL_PUBLISH") }}</a-button>
        </div>
      </section>
      <section class="moment-feed">
        <article v-for="item in moments" :key="item.id" class="moment surface">
          <div class="moment-author"><div class="avatar">{{ item.authorName.slice(0,1).toUpperCase() }}</div><div><strong>{{ item.authorName }}</strong><time>{{ dayjs(item.createdAt).format('YYYY-MM-DD HH:mm') }}</time></div><a-button v-if="item.authorUuid !== ownerUuid" type="text" :title="t('SOCIAL_REPORT_MOMENT')" @click="openReport('moment', item.id, item.authorUuid, item.authorName)"><FlagOutlined /></a-button><a-button v-if="item.authorUuid === ownerUuid || state.userInfo?.permission === 10" type="text" danger :title="t('SOCIAL_DELETE_MOMENT')" @click="removeMoment(item)"><DeleteOutlined /></a-button></div>
          <p v-if="item.content" class="moment-content">{{ item.content }}</p>
          <a-image-preview-group v-if="item.imageUrls?.length"><div class="moment-image-grid" :class="`image-count-${Math.min(item.imageUrls.length, 4)}`"><a-image v-for="url in item.imageUrls" :key="url" :src="url" :alt="t('SOCIAL_MOMENT_IMAGE')" /></div></a-image-preview-group>
          <div class="moment-toolbar"><a-button type="text" @click="toggleMomentReplies(item.id)"><CommentOutlined /> {{ t("SOCIAL_REPLY") }}<span v-if="item.replies?.length"> {{ item.replies.length }}</span></a-button></div>
          <div v-if="expandedReplyMomentIds.has(item.id)" class="moment-replies">
            <div v-for="reply in item.replies || []" :key="reply.id" class="moment-reply"><span class="reply-avatar">{{ reply.authorName.slice(0,1).toUpperCase() }}</span><div><strong>{{ reply.authorName }}</strong><p>{{ reply.content }}</p><time>{{ dayjs(reply.createdAt).format('MM-DD HH:mm') }}</time></div><a-button v-if="reply.authorUuid === ownerUuid || state.userInfo?.permission === 10" type="text" danger size="small" :title="t('SOCIAL_DELETE_REPLY')" @click="removeMomentReply(item, reply)"><DeleteOutlined /></a-button></div>
            <a-empty v-if="!item.replies?.length" :description="t('SOCIAL_NO_REPLIES')" />
            <div class="reply-composer"><a-textarea v-model:value="replyDrafts[item.id]" :disabled="Boolean(activeBan)" :auto-size="{ minRows: 1, maxRows: 3 }" :maxlength="500" :placeholder="t('SOCIAL_REPLY_PLACEHOLDER')" @keydown.ctrl.enter.prevent="submitMomentReply(item)" /><a-button type="primary" :loading="replySubmittingId === item.id" :disabled="Boolean(activeBan) || !String(replyDrafts[item.id] || '').trim()" @click="submitMomentReply(item)"><SendOutlined /></a-button></div>
          </div>
        </article>
        <a-empty v-if="!moments.length" :description="t('SOCIAL_NO_MOMENTS')" />
      </section>
    </div>

    <a-drawer v-model:open="showGroupDetails" class="group-details-drawer" :title="t('SOCIAL_GROUP_DETAILS')" placement="right" width="min(340px, 100vw)">
      <template v-if="activeGroup"><div class="group-identity"><div class="history-icon"><TeamOutlined /></div><h3>{{ activeGroup.name }}</h3><code>{{ activeGroup.groupNumber }}</code><p>{{ t("SOCIAL_GROUP_NUMBER_HINT") }}</p></div><div class="member-list"><div v-for="member in activeGroup.members" :key="member.uuid" class="member"><div class="avatar">{{ member.userName.slice(0,1).toUpperCase() }}</div><span>{{ member.userName }}<small v-if="member.uuid === activeGroup.ownerUuid"><CrownOutlined /> {{ t("SOCIAL_OWNER") }}</small><small v-else-if="activeGroup.administratorUuids.includes(member.uuid)"><SafetyCertificateOutlined /> {{ t("SOCIAL_ADMINISTRATOR") }}</small></span><a-dropdown v-if="member.uuid !== ownerUuid && (activeGroup.ownerUuid === ownerUuid || (activeGroup.administratorUuids.includes(ownerUuid) && !activeGroup.administratorUuids.includes(member.uuid)))"><a-button type="text">•••</a-button><template #overlay><a-menu><a-menu-item v-if="activeGroup.ownerUuid === ownerUuid" @click="setAdministrator(activeGroup, member, !activeGroup.administratorUuids.includes(member.uuid))">{{ activeGroup.administratorUuids.includes(member.uuid) ? t("SOCIAL_REMOVE_ADMIN") : t("SOCIAL_SET_ADMIN") }}</a-menu-item><a-menu-item v-if="activeGroup.ownerUuid === ownerUuid" @click="transferGroupOwner(activeGroup, member)">{{ t("SOCIAL_TRANSFER_OWNER_ACTION") }}</a-menu-item><a-menu-item danger @click="removeMember(activeGroup, member)">{{ t("SOCIAL_REMOVE_MEMBER_ACTION") }}</a-menu-item></a-menu></template></a-dropdown></div></div><div class="group-actions"><a-button v-if="activeGroup.ownerUuid === ownerUuid" block @click="openEditGroup(activeGroup)"><EditOutlined /> {{ t("SOCIAL_EDIT_GROUP") }}</a-button><a-button v-if="activeGroup.ownerUuid === ownerUuid" block danger @click="deleteGroup(activeGroup)"><DeleteOutlined /> {{ t("SOCIAL_DELETE_GROUP_ACTION") }}</a-button><a-button v-else block danger @click="leaveGroup(activeGroup)"><LogoutOutlined /> {{ t("SOCIAL_LEAVE_GROUP_ACTION") }}</a-button></div></template>
    </a-drawer>
    <a-modal v-model:open="showAddFriendModal" :title="t('SOCIAL_ADD_FRIEND')" width="min(500px, calc(100vw - 24px))" :footer="null"><a-form layout="vertical"><a-form-item :label="t('SOCIAL_SEARCH_USER')"><a-input-search v-model:value="searchText" :placeholder="t('SOCIAL_SEARCH_USER')" enter-button @search="searchUsers" /></a-form-item><a-form-item :label="t('SOCIAL_REQUEST_MESSAGE')"><a-input v-model:value="friendRequestMessage" :maxlength="200" :placeholder="t('SOCIAL_REQUEST_MESSAGE')" /></a-form-item></a-form><div class="modal-result-list"><div v-for="user in userResults" :key="user.uuid" class="request-row"><span class="avatar">{{ user.userName.slice(0,1).toUpperCase() }}</span><strong>{{ user.userName }}</strong><a-button type="primary" size="small" @click="addFriend(user)"><UserAddOutlined /> {{ t("SOCIAL_ADD") }}</a-button></div></div></a-modal>
    <a-modal v-model:open="showJoinGroupModal" :title="t('SOCIAL_FIND_GROUP')" width="min(500px, calc(100vw - 24px))" :footer="null"><a-form layout="vertical"><a-form-item :label="t('SOCIAL_GROUP_NUMBER_PLACEHOLDER')"><a-input-search v-model:value="groupNumberSearch" :placeholder="t('SOCIAL_GROUP_NUMBER_PLACEHOLDER')" enter-button @search="findGroup" /></a-form-item><a-form-item :label="t('SOCIAL_REQUEST_MESSAGE')"><a-input v-model:value="groupRequestMessage" :maxlength="200" :placeholder="t('SOCIAL_REQUEST_MESSAGE')" /></a-form-item></a-form><div v-if="groupSearchResult" class="group-result modal-group-result"><div><strong>{{ groupSearchResult.name }}</strong><small>{{ groupSearchResult.groupNumber }} · {{ t("SOCIAL_MEMBER_COUNT", { count: groupSearchResult.memberCount }) }}</small></div><a-button type="primary" :disabled="groupSearchResult.joined" @click="requestJoinGroup">{{ groupSearchResult.joined ? t("SOCIAL_ALREADY_JOINED") : t("SOCIAL_REQUEST_JOIN") }}</a-button></div></a-modal>
    <a-drawer v-model:open="showRequestsDrawer" :title="t('SOCIAL_FRIEND_REQUESTS')" placement="right" width="min(460px, 100vw)"><a-tabs><a-tab-pane key="friend" :tab="`${t('SOCIAL_FRIEND_REQUESTS')} ${incomingFriendRequests.length}`"><div v-for="item in incomingFriendRequests" :key="item.id" class="approval-row"><div><strong>{{ item.requester.userName }}</strong><p>{{ item.message || t("SOCIAL_NO_REQUEST_MESSAGE") }}</p></div><span><a-button type="primary" size="small" @click="handleFriendRequest(item,true)"><CheckOutlined /></a-button><a-button size="small" @click="handleFriendRequest(item,false)"><CloseOutlined /></a-button></span></div><a-empty v-if="!incomingFriendRequests.length" :description="t('SOCIAL_NO_FRIEND_REQUESTS')" /><div class="request-subtitle">{{ t("SOCIAL_SENT_REQUESTS") }}</div><div v-for="item in outgoingFriendRequests" :key="item.id" class="approval-row"><strong>{{ item.target.userName }}</strong><a-tag>{{ t("SOCIAL_PENDING") }}</a-tag></div></a-tab-pane><a-tab-pane key="group" :tab="`${t('SOCIAL_JOIN_REQUESTS')} ${manageableJoinRequests.length}`"><div v-for="item in manageableJoinRequests" :key="item.id" class="approval-row"><div><strong>{{ item.requester.userName }}</strong><p>{{ item.groupName }} · {{ item.message || t("SOCIAL_NO_REQUEST_MESSAGE") }}</p></div><span><a-button type="primary" size="small" @click="handleJoinRequest(item,true)"><CheckOutlined /></a-button><a-button size="small" @click="handleJoinRequest(item,false)"><CloseOutlined /></a-button></span></div><a-empty v-if="!manageableJoinRequests.length" :description="t('SOCIAL_NO_JOIN_REQUESTS')" /></a-tab-pane></a-tabs></a-drawer>
    <a-modal v-model:open="showGroupModal" :title="t(editingGroupId ? 'SOCIAL_EDIT_GROUP' : 'SOCIAL_CREATE_GROUP')" width="min(520px, calc(100vw - 24px))" :confirm-loading="groupSaving" :ok-button-props="{ disabled: !groupName.trim() || !selectedGroupMemberUuids.length }" @ok="saveGroup"><a-form layout="vertical"><a-form-item :label="t('SOCIAL_GROUP_NAME')" required><a-input v-model:value="groupName" :maxlength="60" /></a-form-item><a-form-item :label="t('SOCIAL_INITIAL_MEMBERS')" required><div class="group-member-picker"><label v-for="friend in friends" :key="friend.uuid" class="group-member-option"><a-checkbox :checked="selectedGroupMemberUuids.includes(friend.uuid)" @change="toggleGroupMember(friend.uuid, $event.target.checked)" /><span class="avatar">{{ friend.userName.slice(0,1).toUpperCase() }}</span><strong>{{ friend.userName }}</strong></label><a-empty v-if="!friends.length" :description="t('SOCIAL_NO_FRIENDS')" /></div><div class="member-selection-summary">{{ selectedGroupMemberUuids.length ? t("SOCIAL_SELECTED_MEMBER_COUNT", { count: selectedGroupMemberUuids.length }) : t("SOCIAL_NO_MEMBERS_SELECTED") }}</div></a-form-item></a-form></a-modal>
    <a-modal v-model:open="showReportModal" title="举报不当内容" @ok="submitReport"><a-form layout="vertical"><a-alert type="info" show-icon :message="`举报对象：${reportTarget?.targetName || ''}`" /><a-form-item label="违规类型"><a-select v-model:value="reportForm.category" :options="[{value:'abuse',label:'辱骂或骚扰'},{value:'fraud',label:'诈骗或赌博'},{value:'pornography',label:'色情低俗'},{value:'illegal',label:'违法违规'},{value:'privacy',label:'侵犯隐私'},{value:'other',label:'其他'}]" /></a-form-item><a-form-item label="补充说明"><a-textarea v-model:value="reportForm.details" :rows="4" :maxlength="1000" show-count /></a-form-item></a-form></a-modal>
    <a-modal v-model:open="showAppealModal" :title="t('SOCIAL_APPEAL_TITLE')" :confirm-loading="appealSubmitting" :ok-button-props="{ disabled: !activeBan || Boolean(pendingAppeal) || !appealContent.trim() }" @ok="submitAppeal"><a-alert type="warning" show-icon :message="activeBan?.reason || t('SOCIAL_ACCOUNT_SUSPENDED')" /><a-form layout="vertical"><a-form-item :label="t('SOCIAL_APPEAL_DETAILS')"><a-textarea v-model:value="appealContent" :rows="6" :maxlength="2000" show-count :placeholder="t('SOCIAL_APPEAL_PLACEHOLDER')" /></a-form-item></a-form></a-modal>
  </section></template></CardPanel>
</template>

<style scoped lang="scss">
.social-shell{min-height:0;padding:24px}.social-head{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-bottom:20px}.social-head h2{margin:3px 0 5px;font-size:24px}.social-head p,.detail-panel p,.approval-row p{margin:0;color:var(--text-muted)}.eyebrow,.section-label{color:var(--accent-primary,var(--color-primary));font-size:12px;font-weight:700}.surface{border:1px solid var(--border-subtle);background:var(--surface-card);backdrop-filter:saturate(145%) blur(16px);box-shadow:inset 0 1px rgba(255,255,255,.08)}.chat-workspace{display:grid;grid-template-columns:250px minmax(380px,1fr)260px;height:clamp(420px,calc(100dvh - 300px),520px);min-height:420px}.conversation-panel,.detail-panel,.contact-panel{padding:14px}.conversation-panel,.detail-panel{min-height:0;overflow-y:auto}.conversation-panel{border-right:0}.detail-panel{border-left:0}.conversation{display:grid;grid-template-columns:36px minmax(0,1fr);align-items:center;gap:10px;width:100%;margin-top:7px;padding:10px;color:inherit;text-align:left;border:0;background:transparent;cursor:pointer}.conversation:hover,.conversation.active{background:var(--accent-soft)}.conversation strong,.conversation small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.conversation small,.member small,.group-result small,time{color:var(--text-muted);font-size:11px}.avatar{display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--accent-soft);color:var(--accent-primary,var(--color-primary));font-weight:700;flex:none}.section-label{margin:18px 8px 5px}.section-title-row,.message-head,.moment-author,.request-row,.approval-row,.group-result{display:flex;align-items:center;justify-content:space-between;gap:10px}.message-panel{display:grid;grid-template-rows:auto minmax(0,1fr) auto;min-height:0}.message-head{padding:14px 18px;border-bottom:1px solid var(--border-subtle)}.message-head strong,.message-head small{display:block}.message-list{min-height:0;padding:18px;overflow-y:auto}.message-list :deep(.ant-empty){margin:42px auto 20px}.message-row{display:flex;align-items:flex-start;gap:9px;margin-bottom:14px}.message-row.mine{flex-direction:row-reverse}.bubble{max-width:min(72%,620px);padding:9px 12px;border:1px solid var(--border-subtle);background:var(--surface-elevated,var(--surface-card))}.mine .bubble{background:var(--accent-soft)}.message-meta{display:flex;align-items:center;justify-content:space-between;gap:20px;font-size:12px}.message-meta>span{display:flex;align-items:center}.bubble p,.moment p{margin:4px 0 0;white-space:pre-wrap;word-break:break-word}.recalled{color:var(--text-muted);font-style:italic}.composer{padding:10px 12px 12px;border-top:1px solid var(--border-subtle)}.composer-controls{display:grid;grid-template-columns:40px minmax(0,1fr) auto;align-items:end;gap:8px}.composer-controls>.ant-btn{min-height:38px}.media-file-input{display:none}.composer-media{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:7px;margin-bottom:9px}.composer-media-item{position:relative;min-width:0;aspect-ratio:1;overflow:hidden;border:1px solid var(--border-subtle);background:var(--surface-elevated,var(--surface-card))}.composer-media-item img,.composer-media-item video{width:100%;height:100%;object-fit:cover}.remove-media{position:absolute;top:4px;right:4px;width:24px;height:24px;padding:0}.media-type{position:absolute;left:5px;bottom:5px;padding:1px 5px;border-radius:4px;background:rgba(0,0,0,.62);color:#fff;font-size:10px}.message-media-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px;margin-top:8px;max-width:480px}.message-media-grid.media-count-1{grid-template-columns:minmax(180px,360px)}.message-media-grid.media-count-2{grid-template-columns:repeat(2,minmax(120px,240px))}.message-media-grid :deep(.ant-image),.message-media-grid video{display:block;width:100%;aspect-ratio:4/3;overflow:hidden;background:#000}.message-media-grid :deep(.ant-image-img){width:100%;height:100%;object-fit:cover}.message-media-grid video{object-fit:contain}.history-icon{display:grid;place-items:center;width:54px;height:54px;margin:20px auto 0;border-radius:50%;color:var(--accent-primary,var(--color-primary));background:var(--accent-soft);font-size:22px}.detail-panel h3,.group-identity{text-align:center}.group-identity code{display:inline-block;padding:3px 8px;background:var(--accent-soft)}.member-list{margin-top:16px}.member{display:grid;grid-template-columns:36px minmax(0,1fr) auto;align-items:center;gap:9px;margin:9px 0}.member span,.member small{display:block}.group-actions{display:grid;gap:8px;margin-top:18px}.detail-panel>button{margin-top:10px}.contacts-layout{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}.contact-panel{min-height:520px}.contact-panel h3{margin:5px 0 14px}.contact-panel .ant-input-affix-wrapper{margin-bottom:8px}.result-list{margin-bottom:22px}.request-row,.approval-row,.group-result{padding:10px 0;border-bottom:1px solid var(--border-subtle)}.request-row strong{flex:1}.approval-row>div{min-width:0}.approval-row>span{display:flex;gap:6px}.group-result{margin:12px 0 24px}.group-result strong,.group-result small{display:block}.moments-layout{display:grid;grid-template-columns:minmax(280px,350px) minmax(0,720px);align-items:start;justify-content:center;gap:18px}.moment-compose,.moment{padding:18px}.moment-compose{position:sticky;top:12px}.moment-compose h3{margin-top:0}.moment-feed{min-width:0}.moment{margin-bottom:12px;overflow:hidden}.moment-author{justify-content:flex-start}.moment-author>div:nth-child(2){min-width:0;flex:1}.moment-author strong,.moment-author time{display:block}.moment-content{margin:14px 0 0!important;line-height:1.7}.moment-compose-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px}.moment-compose-actions :deep(.ant-upload){display:block}.image-count{color:var(--text-muted);font-size:12px}.moment-image-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-top:12px}.moment-image-grid.image-count-1{grid-template-columns:minmax(0,420px)}.moment-image-grid.image-count-2{grid-template-columns:repeat(2,minmax(0,1fr))}.moment-image-item,.moment-image-grid :deep(.ant-image){position:relative;width:100%;aspect-ratio:1;overflow:hidden;background:var(--surface-elevated,var(--surface-card))}.moment-image-item img,.moment-image-grid :deep(.ant-image-img){width:100%;height:100%;object-fit:cover}.remove-image{position:absolute;top:6px;right:6px;width:28px;height:28px;padding:0}.moment-toolbar{display:flex;justify-content:flex-end;margin-top:8px;border-top:1px solid var(--border-subtle)}.moment-replies{padding:12px;background:var(--surface-elevated,var(--surface-card))}.moment-reply{display:grid;grid-template-columns:28px minmax(0,1fr) 28px;align-items:start;gap:9px;padding:9px 0;border-bottom:1px solid var(--border-subtle)}.moment-reply:last-of-type{border-bottom:0}.reply-avatar{display:grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--accent-soft);color:var(--accent-primary,var(--color-primary));font-size:11px;font-weight:700}.moment-reply p{margin:2px 0!important;line-height:1.55}.moment-reply time{display:block}.reply-composer{display:grid;grid-template-columns:minmax(0,1fr) 40px;align-items:end;gap:8px;margin-top:10px}.reply-composer .ant-btn{width:40px;height:38px;padding:0}
.chat-workspace{height:clamp(360px,calc(100dvh - 360px),520px);min-height:360px}.message-list :deep(.ant-empty){margin:28px auto 12px}
.message-title{min-width:0;flex:1}.message-title strong,.message-title small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.message-tools{display:flex;align-items:center}.mobile-conversation-back,.compact-group-details{display:none}
.message-content{display:flex;align-items:flex-end;gap:4px;max-width:min(78%,680px)}.mine .message-content{flex-direction:row-reverse}.message-content .bubble{max-width:100%}.recall-action{min-width:26px;width:26px;height:26px;padding:0;color:var(--text-muted);opacity:0;transition:opacity .16s,color .16s}.message-row:hover .recall-action,.recall-action:focus-visible{opacity:1}.recall-action:hover{color:var(--accent-primary,var(--color-primary))}.recall-notice{display:flex;justify-content:center;margin:12px 0}.recall-notice span{padding:3px 10px;border:1px solid var(--border-subtle);border-radius:999px;background:var(--surface-elevated,var(--surface-card));color:var(--text-muted);font-size:12px;line-height:1.6}
.message-actions{display:flex;align-items:center}.ban-alert{margin:-6px 0 16px}.ban-alert :deep(.ant-alert-description){display:flex;align-items:center;justify-content:space-between;gap:12px}
.section-actions,.directory-actions{display:flex;align-items:center;gap:4px}.section-actions :deep(.ant-btn){display:grid;place-items:center;width:28px;height:28px;padding:0}.contact-directory{min-height:560px;padding:18px}.directory-head{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:2px 2px 14px}.directory-head h3{margin:3px 0 0;font-size:18px}.directory-actions :deep(.ant-btn){display:grid;place-items:center;width:36px;height:36px;padding:0}.directory-tabs :deep(.ant-tabs-nav){margin-bottom:8px}.directory-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 12px}.directory-row{display:grid;grid-template-columns:38px minmax(0,1fr) 32px;align-items:center;gap:11px;width:100%;padding:12px 10px;border-bottom:1px solid var(--border-subtle);background:transparent;color:inherit;text-align:left;transition:background .16s,color .16s}.directory-row:hover{background:var(--accent-soft)}.directory-row>svg{color:var(--text-muted)}button.directory-row{border:0;border-bottom:1px solid var(--border-subtle);cursor:pointer}.directory-copy{min-width:0;padding:0;border:0;background:transparent;color:inherit;text-align:left;cursor:pointer}.directory-copy strong,.directory-copy small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.directory-copy small{margin-top:2px;color:var(--text-muted);font-size:12px}.directory-more{width:32px;height:32px;padding:0}.modal-result-list{max-height:340px;overflow-y:auto}.modal-group-result{margin-bottom:0;padding:14px;border:1px solid var(--border-subtle);background:var(--accent-soft)}.request-subtitle{margin-top:22px;color:var(--text-muted);font-size:12px;font-weight:700}
.directory-row-clickable{cursor:pointer}.directory-row-clickable:focus-visible{outline:2px solid var(--accent-primary,var(--color-primary));outline-offset:-2px}.group-member-picker{max-height:280px;overflow-y:auto;border:1px solid var(--border-subtle);background:var(--surface-elevated,var(--surface-card))}.group-member-option{display:grid;grid-template-columns:24px 32px minmax(0,1fr);align-items:center;gap:9px;min-height:52px;padding:8px 10px;border-bottom:1px solid var(--border-subtle);cursor:pointer}.group-member-option:last-child{border-bottom:0}.group-member-option:hover{background:var(--accent-soft)}.group-member-option .avatar{width:32px;height:32px;font-size:12px}.group-member-option strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.member-selection-summary{margin-top:7px;color:var(--text-muted);font-size:12px}
@media(max-width:1100px){.chat-workspace{grid-template-columns:220px minmax(0,1fr)}.detail-panel{display:none}.compact-group-details{display:inline-flex}.contacts-layout{grid-template-columns:1fr 1fr}.contacts-layout section:last-child{grid-column:1/-1}}
@media(max-width:720px){.social-shell{min-height:0;padding:10px}.social-head{align-items:stretch;flex-direction:column;gap:10px;margin-bottom:12px}.social-head>div:first-child{display:none}.social-head :deep(.ant-segmented){width:100%;padding:3px}.social-head :deep(.ant-segmented-group){display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}.social-head :deep(.ant-segmented-item-label){padding:0 6px;white-space:nowrap}.chat-workspace,.contacts-layout,.moments-layout{display:block}.chat-workspace{height:auto;min-height:0}.conversation-panel{min-height:calc(100dvh - 190px);padding:10px;border-right:1px solid var(--border-subtle);overflow-y:visible}.chat-workspace .message-panel{display:none}.chat-workspace.mobile-chat-open .conversation-panel{display:none}.chat-workspace.mobile-chat-open .message-panel{display:grid}.mobile-conversation-back{display:inline-flex}.message-head{gap:4px;padding:8px}.message-head .ant-btn{flex:none}.message-title small{font-size:10px}.message-panel{height:calc(100dvh - 234px);min-height:420px;max-height:720px}.message-list{min-height:0;max-height:none;padding:12px 8px}.message-list :deep(.ant-empty){margin:36px auto 16px}.message-row{gap:6px}.message-row>.avatar{width:30px;height:30px;font-size:12px}.bubble{max-width:82%;padding:8px 9px}.message-meta{gap:8px}.message-meta strong{max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.message-meta .ant-btn{height:24px;padding:0 3px;font-size:11px}.composer{padding:8px calc(8px + env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) calc(8px + env(safe-area-inset-left))}.composer-controls{grid-template-columns:38px minmax(0,1fr) 42px;gap:6px}.composer-controls .ant-btn{width:100%;height:38px;padding:0}.composer-controls>.ant-btn:not(.ant-btn-loading) span:not(.anticon){display:none}.composer-media{grid-template-columns:repeat(4,minmax(0,1fr));gap:5px}.message-media-grid{grid-template-columns:repeat(2,minmax(0,1fr));max-width:min(72vw,360px)}.message-media-grid.media-count-1{grid-template-columns:minmax(0,min(72vw,320px))}.message-media-grid :deep(.ant-image),.message-media-grid video{aspect-ratio:1}.contact-panel,.moment-compose{min-height:0;margin-bottom:10px;padding:12px;border-right:1px solid var(--border-subtle)}.request-row,.approval-row,.group-result{align-items:flex-start;flex-wrap:wrap}.request-row strong,.approval-row>div,.group-result>div{min-width:0;flex:1 1 150px;overflow-wrap:anywhere}.request-row>.avatar{flex:none}.approval-row>span{margin-left:auto}.group-result>.ant-btn{width:100%}.moments-layout>section:last-child{min-width:0}.moment-compose{position:static}.moment{padding:13px}.moment-compose-actions{align-items:stretch;flex-direction:column}.moment-compose-actions :deep(.ant-upload),.moment-compose-actions :deep(.ant-btn){width:100%}.moment-image-grid{gap:4px}.moment-replies{margin:0 -13px -13px;padding:10px 13px}.reply-composer{position:sticky;bottom:0;padding-bottom:env(safe-area-inset-bottom);background:var(--surface-elevated,var(--surface-card))}.member{grid-template-columns:32px minmax(0,1fr) auto}.member .avatar{width:32px;height:32px}.contact-panel{min-height:0}}
@media(max-width:720px){.message-content{max-width:82%}.recall-action{opacity:.62}.recall-notice{margin:9px 0}.recall-notice span{max-width:90%;text-align:center}}
@media(max-width:720px){.ban-alert{margin:0 0 10px}.ban-alert :deep(.ant-alert-description){align-items:flex-start;flex-direction:column;gap:4px}.message-actions{flex-direction:column}}
@media(max-width:720px){.contact-directory{min-height:calc(100dvh - 190px);padding:12px}.directory-head{align-items:flex-start}.directory-actions{display:grid;grid-template-columns:repeat(4,36px)}.directory-list{grid-template-columns:1fr}.directory-row{padding:11px 6px}.directory-tabs :deep(.ant-tabs-tab){padding:9px 0}}
@media(max-width:380px){.social-shell{padding:6px}.social-head :deep(.ant-segmented-item-label){padding:0 2px;font-size:12px}.conversation{padding:9px 7px}.message-panel{height:calc(100dvh - 234px)}.bubble{max-width:80%}.message-content{max-width:80%}.message-meta strong{max-width:82px}}
.message-panel{position:relative}
.peer-file-head-button{position:absolute;z-index:2;top:8px;right:50px;width:36px;height:36px}
.peer-file-row{display:grid;grid-template-columns:34px minmax(0,1fr) auto;align-items:center;gap:9px;min-width:min(360px,60vw);margin-top:7px;padding:9px 0;border-top:1px solid var(--border-subtle)}
.peer-file-icon{display:grid;place-items:center;width:34px;height:34px;color:var(--accent-primary,var(--color-primary));background:var(--accent-soft);font-size:17px}
.peer-file-copy{min-width:0}.peer-file-copy strong,.peer-file-copy small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.peer-file-copy small{margin-top:2px;color:var(--text-muted);font-size:11px}.peer-file-copy :deep(.ant-progress){display:block;margin-top:5px;line-height:1}
.peer-file-actions{display:flex;align-items:center;gap:5px}.peer-file-actions :deep(.ant-btn){width:28px;height:28px;padding:0}
@media(max-width:720px){.peer-file-head-button{top:2px;right:40px;width:34px;height:34px}.peer-file-row{grid-template-columns:30px minmax(0,1fr) auto;min-width:min(260px,68vw);gap:7px}.peer-file-icon{width:30px;height:30px}.peer-file-actions{gap:3px}.peer-file-actions :deep(.ant-btn){width:26px;height:26px}}
</style>

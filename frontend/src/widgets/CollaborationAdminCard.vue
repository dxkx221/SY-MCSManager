<script setup lang="ts">
import SupportTicketCard from "@/components/SupportTicketCard.vue";
import { formatPeerFileSize } from "@/hooks/usePeerFileTransfer";
import { t } from "@/lang/i18n";
import { getUserInfo } from "@/services/apis";
import {
  createStaffRole,
  deleteStaffRole,
  getCollaborationCatalog,
  handleCollaborationApproval,
  listCollaborationApprovals,
  listCollaborationAudit,
  listStaffRoles,
  listSupportTickets,
  updateStaffAccount,
  updateStaffRole,
  type ApprovalItem,
  type AuditItem,
  type StaffRoleItem,
  type TicketItem
} from "@/services/apis/collaboration";
import { useAppStateStore } from "@/stores/useAppStateStore";
import {
  createSocialModerationBan,
  createSocialModerationWarning,
  liftSocialModerationGroupSuspension,
  liftSocialModerationBan,
  listSocialModerationAppeals,
  listSocialModerationBans,
  listSocialModerationConversationMessages,
  listSocialModerationConversations,
  listSocialModerationGroups,
  listSocialModerationReports,
  resolveSocialModerationAppeal,
  resolveSocialModerationReport,
  suspendSocialModerationGroup,
  type SocialAppeal,
  type SocialBan,
  type SocialGroup,
  type SocialMessage,
  type SocialModerationConversation,
  type SocialModerationMessage,
  type SocialReport
} from "@/services/apis/social";
import { reportErrorMsg } from "@/tools/validator";
import type { LayoutCard } from "@/types";
import type { BaseUserInfo } from "@/types/user";
import { CheckOutlined, DeleteOutlined, EditOutlined, FileOutlined, GlobalOutlined, ReloadOutlined, SafetyCertificateOutlined, StopOutlined, TeamOutlined, UserOutlined, WarningOutlined } from "@ant-design/icons-vue";
import { message, Modal } from "ant-design-vue";
import dayjs, { type Dayjs } from "dayjs";
import { computed, h, nextTick, onMounted, ref } from "vue";

defineProps<{ card: LayoutCard }>();

const { state } = useAppStateStore();
const activeTab = ref("roles");
const loading = ref(false);
const roles = ref<StaffRoleItem[]>([]);
const users = ref<BaseUserInfo[]>([]);
const approvals = ref<ApprovalItem[]>([]);
const audits = ref<AuditItem[]>([]);
const tickets = ref<TicketItem[]>([]);
const moderationConversations = ref<SocialModerationConversation[]>([]);
const activeModerationConversationId = ref("");
const moderationThread = ref<SocialModerationMessage[]>([]);
const moderationThreadLoading = ref(false);
const moderationThreadPane = ref<HTMLElement>();
const socialReports = ref<SocialReport[]>([]);
const socialBans = ref<SocialBan[]>([]);
const socialAppeals = ref<SocialAppeal[]>([]);
const moderationGroups = ref<SocialGroup[]>([]);
const moderationSection = ref("messages");
const moderationConversationKind = ref("");
const showBanModal = ref(false);
const banForm = ref({ userUuid: "", userName: "", reportId: "", durationMs: 24 * 60 * 60 * 1000, reason: "" });
const showWarningModal = ref(false);
const warningForm = ref({ targetType: "user" as "user" | "group", userUuid: "", groupId: "", targetName: "", content: "请立即停止发送违规内容。平台已记录本次行为，再次违规将暂停社交账号或群聊。" });
const showGroupBanModal = ref(false);
const groupBanForm = ref({ groupId: "", groupName: "", durationMs: 24 * 60 * 60 * 1000, reason: "" });
const permissionCatalog = ref<string[]>([]);
const editingRole = ref<StaffRoleItem>();
const showRoleModal = ref(false);
const roleForm = ref({ name: "", description: "", permissions: [] as string[] });
const staffForm = ref({ userUuid: "", staffRoleId: "", force2FA: true, accountExpiresAt: undefined as Dayjs | undefined, loginIpWhitelist: "" });

const permissionLabels: Record<string, string> = {
  "dashboard.view": "COLLAB_PERMISSION_DASHBOARD_VIEW", "users.view": "COLLAB_PERMISSION_USERS_VIEW",
  "users.manage": "COLLAB_PERMISSION_USERS_MANAGE", "instances.view": "COLLAB_PERMISSION_INSTANCES_VIEW",
  "instances.operate": "COLLAB_PERMISSION_INSTANCES_OPERATE", "instances.files": "COLLAB_PERMISSION_INSTANCES_FILES",
  "instances.configure": "COLLAB_PERMISSION_INSTANCES_CONFIGURE", "instances.members": "COLLAB_PERMISSION_INSTANCES_MEMBERS",
  "nodes.view": "COLLAB_PERMISSION_NODES_VIEW", "nodes.manage": "COLLAB_PERMISSION_NODES_MANAGE",
  "redeem.view": "COLLAB_PERMISSION_REDEEM_VIEW", "redeem.manage": "COLLAB_PERMISSION_REDEEM_MANAGE",
  "plans.manage": "COLLAB_PERMISSION_PLANS_MANAGE", "tickets.manage": "COLLAB_PERMISSION_TICKETS_MANAGE",
  "approvals.review": "COLLAB_PERMISSION_APPROVALS_REVIEW", "audit.view": "COLLAB_PERMISSION_AUDIT_VIEW",
  "settings.manage": "COLLAB_PERMISSION_SETTINGS_MANAGE", "tickets.review": "工单审核", "social.moderate": "聊天监管"
};

function permissionLabel(permission: string) {
  const label = permissionLabels[permission] || permission;
  return label.startsWith("COLLAB_") ? t(label) : label;
}

const isOwner = computed(() => !state.userInfo?.staffRoleId);
const can = (permission: string) => isOwner.value || Boolean(state.userInfo?.staffPermissions?.includes(permission));
const staffUsers = computed(() => users.value.filter((user) => user.staffRoleId));
const pendingApprovals = computed(() => approvals.value.filter((item) => item.status === "pending").length);
const openTickets = computed(() => tickets.value.filter((item) => item.status !== "closed").length);
const suspendedGroups = computed(() => moderationGroups.value.filter((group) => group.suspendedAt));
const activeModerationConversation = computed(() => moderationConversations.value.find((item) => item.id === activeModerationConversationId.value));
const filteredModerationConversations = computed(() => moderationConversations.value.filter((item) => !moderationConversationKind.value || item.kind === moderationConversationKind.value));
const activeModerationGroup = computed(() => {
  const groupId = activeModerationConversation.value?.groupId;
  return groupId ? moderationGroups.value.find((group) => group.id === groupId) : undefined;
});

async function optional<T>(request: Promise<T>, fallback: T) {
  try { return await request; } catch { return fallback; }
}

async function loadAll() {
  loading.value = true;
  try {
    const [catalog, roleResult, userResult, approvalResult, auditResult, ticketResult, moderationResult, reportResult, banResult, appealResult, groupResult] = await Promise.all([
      getCollaborationCatalog().execute({ forceRequest: true }),
      can("users.manage") ? optional(listStaffRoles().execute({ forceRequest: true }), null) : Promise.resolve(null),
      can("users.view") ? optional(getUserInfo().execute({ params: { userName: "", page: 1, page_size: 50, role: "" }, forceRequest: true }), null) : Promise.resolve(null),
      can("approvals.review") ? optional(listCollaborationApprovals().execute({ forceRequest: true }), null) : Promise.resolve(null),
      can("audit.view") ? optional(listCollaborationAudit().execute({ params: { limit: 100 }, forceRequest: true }), null) : Promise.resolve(null),
      can("tickets.manage") ? optional(listSupportTickets().execute({ forceRequest: true }), null) : Promise.resolve(null)
      , can("social.moderate") ? optional(listSocialModerationConversations().execute({ forceRequest: true }), null) : Promise.resolve(null),
      can("social.moderate") ? optional(listSocialModerationReports().execute({ params: { status: "pending" }, forceRequest: true }), null) : Promise.resolve(null),
      can("social.moderate") ? optional(listSocialModerationBans().execute({ params: { activeOnly: true }, forceRequest: true }), null) : Promise.resolve(null),
      can("social.moderate") ? optional(listSocialModerationAppeals().execute({ params: { status: "pending" }, forceRequest: true }), null) : Promise.resolve(null),
      can("social.moderate") ? optional(listSocialModerationGroups().execute({ params: { suspendedOnly: false }, forceRequest: true }), null) : Promise.resolve(null)
    ]);
    permissionCatalog.value = catalog.value?.staffPermissions || [];
    roles.value = roleResult?.value || [];
    users.value = userResult?.value?.data || [];
    approvals.value = approvalResult?.value || [];
    audits.value = auditResult?.value || [];
    tickets.value = ticketResult?.value || [];
    moderationConversations.value = moderationResult?.value || [];
    socialReports.value = reportResult?.value || [];
    socialBans.value = banResult?.value || [];
    socialAppeals.value = appealResult?.value || [];
    moderationGroups.value = groupResult?.value || [];
    if (can("social.moderate")) {
      const selectedId = moderationConversations.value.some((item) => item.id === activeModerationConversationId.value)
        ? activeModerationConversationId.value
        : moderationConversations.value[0]?.id || "";
      if (selectedId) await openModerationConversation(selectedId);
      else moderationThread.value = [];
    }
  } catch (error: any) { reportErrorMsg(error); }
  finally { loading.value = false; }
}

function openRole(role?: StaffRoleItem) {
  editingRole.value = role;
  roleForm.value = role
    ? { name: role.name, description: role.description, permissions: [...role.permissions] }
    : { name: "", description: "", permissions: [] };
  showRoleModal.value = true;
}

async function saveRole() {
  if (!roleForm.value.name.trim()) return message.warning(t("COLLAB_ENTER_ROLE_NAME"));
  try {
    const api = editingRole.value ? updateStaffRole(editingRole.value.id)() : createStaffRole();
    await api.execute({ data: roleForm.value });
    message.success(t("COLLAB_ROLE_SAVED"));
    showRoleModal.value = false;
    await loadAll();
  } catch (error: any) { reportErrorMsg(error); }
}

function removeRole(role: StaffRoleItem) {
  Modal.confirm({ title: t("COLLAB_DELETE_ROLE"), content: t("COLLAB_DELETE_ROLE_CONFIRM", { name: role.name }), async onOk() { await deleteStaffRole(role.id)().execute(); await loadAll(); } });
}

async function saveStaff() {
  if (!staffForm.value.userUuid || !staffForm.value.staffRoleId) return message.warning(t("COLLAB_SELECT_STAFF_ROLE"));
  try {
    await updateStaffAccount(staffForm.value.userUuid)().execute({ data: {
      staffRoleId: staffForm.value.staffRoleId,
      force2FA: staffForm.value.force2FA,
      accountExpiresAt: staffForm.value.accountExpiresAt?.valueOf() || 0,
      loginIpWhitelist: staffForm.value.loginIpWhitelist.split(/[,\n]/).map((item) => item.trim()).filter(Boolean)
    } });
    message.success(t("COLLAB_STAFF_SAVED"));
    staffForm.value = { userUuid: "", staffRoleId: "", force2FA: true, accountExpiresAt: undefined, loginIpWhitelist: "" };
    await loadAll();
  } catch (error: any) { reportErrorMsg(error); }
}

function revokeStaff(user: BaseUserInfo) {
  Modal.confirm({ title: t("COLLAB_REVOKE_STAFF"), content: t("COLLAB_REVOKE_STAFF_CONFIRM", { name: user.userName }), async onOk() {
    await updateStaffAccount(user.uuid)().execute({ data: { staffRoleId: "", permission: 1, staffPermissions: [], force2FA: false, accountExpiresAt: 0, loginIpWhitelist: [] } });
    await loadAll();
  } });
}

async function handleApproval(item: ApprovalItem, approved: boolean) {
  try { await handleCollaborationApproval(item.id)().execute({ data: { approved } }); await loadAll(); }
  catch (error: any) { reportErrorMsg(error); }
}

function evidenceText(item: SocialReport) {
  try { return JSON.parse(item.evidence || "{}").content || "无文本证据"; } catch { return item.evidence || "无文本证据"; }
}

async function openModerationConversation(conversationId: string) {
  activeModerationConversationId.value = conversationId;
  moderationThreadLoading.value = true;
  try {
    const result = await listSocialModerationConversationMessages(conversationId)().execute({ forceRequest: true });
    moderationThread.value = result.value || [];
    await nextTick();
    if (moderationThreadPane.value) moderationThreadPane.value.scrollTop = moderationThreadPane.value.scrollHeight;
  } catch (error: any) {
    moderationThread.value = [];
    reportErrorMsg(error);
  } finally {
    moderationThreadLoading.value = false;
  }
}

function contextualMessage(item: SocialModerationMessage): SocialModerationMessage {
  const conversation = activeModerationConversation.value;
  return {
    ...item,
    groupName: conversation?.groupName || "",
    groupNumber: conversation?.groupNumber || "",
    groupSuspended: Boolean(conversation?.groupSuspended)
  };
}

function moderationMessageSide(item: SocialMessage) {
  if (activeModerationConversation.value?.kind !== "private") return "single";
  return item.senderUuid === activeModerationConversation.value.participants[0]?.uuid ? "side-a" : "side-b";
}

function moderationActionTitle(item: { canModerateTarget?: boolean; moderationBlockedReason?: string }) {
  return item.canModerateTarget === false ? item.moderationBlockedReason || "当前账号无权处置该用户" : "";
}

function warnActiveGroup() {
  const conversation = activeModerationConversation.value;
  if (!conversation?.groupId) return;
  warningForm.value = {
    targetType: "group",
    userUuid: "",
    groupId: conversation.groupId,
    targetName: conversation.groupName,
    content: `群聊“${conversation.groupName}”出现违规内容，请群主和管理员立即处理并规范群内交流。`
  };
  showWarningModal.value = true;
}

function suspendActiveGroup() {
  const group = activeModerationGroup.value;
  if (group) openGroupBan(group);
}

function openBan(item: SocialReport) {
  banForm.value = { userUuid: item.targetUserUuid, userName: item.targetUserName, reportId: item.id, durationMs: 24 * 60 * 60 * 1000, reason: item.details || `经核实存在${item.category}违规内容` };
  showBanModal.value = true;
}

function openMessageBan(item: SocialModerationMessage) {
  banForm.value = {
    userUuid: item.senderUuid,
    userName: item.senderName,
    reportId: "",
    durationMs: 24 * 60 * 60 * 1000,
    reason: `监管巡查发现违规聊天内容（${conversationLabel(item)}）`
  };
  showBanModal.value = true;
}

function openWarning(item: SocialModerationMessage, targetType: "user" | "group" = "user") {
  warningForm.value = {
    targetType,
    userUuid: targetType === "user" ? item.senderUuid : "",
    groupId: targetType === "group" ? item.groupId : "",
    targetName: targetType === "group" ? item.groupName : item.senderName,
    content: targetType === "group"
      ? `群聊“${item.groupName}”出现违规内容，请群主和管理员立即处理并规范群内交流。`
      : "请立即停止发送违规内容。平台已记录本次行为，再次违规将暂停社交账号或群聊。"
  };
  showWarningModal.value = true;
}

async function sendWarning() {
  if (!warningForm.value.content.trim()) return message.warning("请输入警告内容");
  try {
    await createSocialModerationWarning().execute({ data: warningForm.value });
    showWarningModal.value = false;
    message.success(warningForm.value.targetType === "group" ? "监管警告已发送给全体群成员" : "监管警告已发送");
  } catch (error: any) { reportErrorMsg(error); }
}

function openGroupBan(item: Pick<SocialGroup, "id" | "name"> | SocialModerationMessage) {
  const groupId = "groupId" in item ? item.groupId : item.id;
  const groupName = "groupName" in item ? item.groupName : item.name;
  groupBanForm.value = {
    groupId,
    groupName,
    durationMs: 24 * 60 * 60 * 1000,
    reason: `监管巡查发现群聊“${groupName}”存在违规内容`
  };
  showGroupBanModal.value = true;
}

async function suspendGroup() {
  if (!groupBanForm.value.reason.trim()) return message.warning("请输入封群原因");
  try {
    await suspendSocialModerationGroup(groupBanForm.value.groupId)().execute({ data: groupBanForm.value });
    showGroupBanModal.value = false;
    message.success("群聊已暂停，所有成员暂时无法继续发言或审批入群");
    await loadAll();
  } catch (error: any) { reportErrorMsg(error); }
}

function liftGroupSuspension(group: SocialGroup) {
  Modal.confirm({
    title: "解除群聊封禁",
    content: `确认恢复群聊“${group.name}”（${group.groupNumber}）？`,
    async onOk() {
      await liftSocialModerationGroupSuspension(group.id)().execute();
      await loadAll();
    }
  });
}

function conversationLabel(item: SocialModerationMessage) {
  if (item.kind === "public") return "公共聊天";
  if (item.kind === "group") return `${item.groupName || "未知群聊"} · 群号 ${item.groupNumber || "-"}`;
  return `${item.senderName} 与 ${item.recipientName || "未知用户"} 的私聊`;
}

function isVideoUrl(url: string) {
  return /\.(mp4|webm)(?:\?|$)/i.test(url);
}

async function createBan() {
  try {
    await createSocialModerationBan().execute({ data: banForm.value });
    if (banForm.value.reportId) await resolveSocialModerationReport(banForm.value.reportId)().execute({ data: { status: "resolved", resolution: `已执行社交封禁：${banForm.value.reason}` } });
    showBanModal.value = false;
    message.success("社交封禁已生效");
    await loadAll();
  } catch (error: any) { reportErrorMsg(error); }
}

async function rejectReport(item: SocialReport) {
  try { await resolveSocialModerationReport(item.id)().execute({ data: { status: "rejected", resolution: "审核后未发现足够违规证据" } }); await loadAll(); }
  catch (error: any) { reportErrorMsg(error); }
}

function liftBan(item: SocialBan) {
  Modal.confirm({ title: "解除社交封禁", content: `确认恢复 ${item.userName} 的社交功能？`, async onOk() { await liftSocialModerationBan(item.id)().execute(); await loadAll(); } });
}

async function handleAppeal(item: SocialAppeal, approved: boolean) {
  try {
    await resolveSocialModerationAppeal(item.id)().execute({ data: { approved, response: approved ? "申诉通过，社交功能已恢复" : "现有证据不足以撤销处罚" } });
    await loadAll();
  } catch (error: any) { reportErrorMsg(error); }
}

onMounted(async () => {
  activeTab.value = can("users.manage") ? "roles" : can("approvals.review") ? "approvals" : can("tickets.manage") ? "tickets" : can("audit.view") ? "audit" : "moderation";
  await loadAll();
});
</script>

<template>
  <CardPanel :padding="false">
    <template #body>
      <section class="collab-admin">
        <header class="page-head">
          <div><span class="eyebrow">{{ t("COLLAB_COMMERCIAL_CONTROL") }}</span><h2>{{ t("COLLAB_ORGANIZATION_TITLE") }}</h2><p>{{ t("COLLAB_ORGANIZATION_DESC") }}</p></div>
          <a-button :icon="h(ReloadOutlined)" :loading="loading" @click="loadAll">{{ t("COLLAB_REFRESH") }}</a-button>
        </header>

        <div class="summary-strip">
          <div><strong>{{ staffUsers.length }}</strong><span>{{ t("COLLAB_ACTIVE_STAFF") }}</span></div>
          <div><strong>{{ roles.length }}</strong><span>{{ t("COLLAB_ROLE_COUNT") }}</span></div>
          <div><strong>{{ pendingApprovals }}</strong><span>{{ t("COLLAB_PENDING_APPROVALS") }}</span></div>
          <div><strong>{{ openTickets }}</strong><span>{{ t("COLLAB_OPEN_TICKETS") }}</span></div>
        </div>

        <a-tabs v-model:active-key="activeTab" class="workspace-tabs">
          <a-tab-pane v-if="can('users.manage')" key="roles" :tab="t('COLLAB_ROLES')">
            <div class="section-bar"><div><h3>{{ t("COLLAB_ROLE_MATRIX") }}</h3><p>{{ t("COLLAB_ROLE_MATRIX_DESC") }}</p></div><a-button v-if="isOwner" type="primary" @click="openRole()">{{ t("COLLAB_NEW_ROLE") }}</a-button></div>
            <div class="role-grid">
              <article v-for="role in roles" :key="role.id" class="surface role-card">
                <div class="role-top"><div><strong>{{ role.name }}</strong><a-tag v-if="role.builtIn">{{ t("COLLAB_BUILT_IN") }}</a-tag></div><a-space v-if="isOwner"><a-button shape="circle" :icon="h(EditOutlined)" @click="openRole(role)"/><a-button v-if="!role.builtIn" danger shape="circle" :icon="h(DeleteOutlined)" @click="removeRole(role)"/></a-space></div>
                <p>{{ role.description || t("COLLAB_NO_DESCRIPTION") }}</p>
                <div class="permission-tags"><a-tag v-for="item in role.permissions" :key="item">{{ permissionLabel(item) }}</a-tag></div>
              </article>
            </div>
          </a-tab-pane>

          <a-tab-pane v-if="can('users.manage')" key="staff" :tab="t('COLLAB_STAFF_ACCOUNTS')">
            <div class="staff-layout">
              <a-form v-if="isOwner" layout="vertical" class="surface staff-form">
                <h3>{{ t("COLLAB_ASSIGN_STAFF") }}</h3>
                <a-form-item :label="t('COLLAB_ACCOUNT')"><a-select v-model:value="staffForm.userUuid" show-search option-filter-prop="label" :options="users.map(user => ({ value: user.uuid, label: user.userName }))" /></a-form-item>
                <a-form-item :label="t('COLLAB_ROLE')"><a-select v-model:value="staffForm.staffRoleId" :options="roles.map(role => ({ value: role.id, label: role.name }))" /></a-form-item>
                <a-form-item :label="t('COLLAB_ACCOUNT_EXPIRY')"><a-date-picker v-model:value="staffForm.accountExpiresAt" show-time class="full" :disabled-date="(date: Dayjs) => date.isBefore(dayjs(), 'day')" /></a-form-item>
                <a-form-item :label="t('COLLAB_LOGIN_IPS')"><a-textarea v-model:value="staffForm.loginIpWhitelist" :rows="3" :placeholder="t('COLLAB_LOGIN_IPS_HINT')" /></a-form-item>
                <a-checkbox v-model:checked="staffForm.force2FA">{{ t("COLLAB_FORCE_2FA") }}</a-checkbox>
                <a-button type="primary" block class="save-button" @click="saveStaff">{{ t("COLLAB_SAVE_STAFF") }}</a-button>
              </a-form>
              <div class="staff-list">
                <article v-for="user in staffUsers" :key="user.uuid" class="surface staff-row">
                  <div class="avatar">{{ user.userName.slice(0, 1).toUpperCase() }}</div>
                  <div class="staff-main"><strong>{{ user.userName }}</strong><span>{{ roles.find(role => role.id === user.staffRoleId)?.name || user.staffRoleId }}</span></div>
                  <a-tag :color="user.force2FA ? 'green' : 'orange'">2FA</a-tag>
                  <a-button v-if="isOwner" danger type="text" :icon="h(DeleteOutlined)" @click="revokeStaff(user)" />
                </article>
                <a-empty v-if="!staffUsers.length" :description="t('COLLAB_NO_STAFF')" />
              </div>
            </div>
          </a-tab-pane>

          <a-tab-pane v-if="can('approvals.review')" key="approvals" :tab="t('COLLAB_APPROVALS')">
            <div class="stack-list"><article v-for="item in approvals" :key="item.id" class="surface workflow-row"><div><strong>{{ item.type }}</strong><span>{{ item.target }}</span><p>{{ item.reason || t("COLLAB_NO_REASON") }}</p></div><div class="workflow-actions"><a-tag>{{ item.status }}</a-tag><a-space v-if="item.status === 'pending'"><a-button type="primary" :icon="h(CheckOutlined)" @click="handleApproval(item, true)">{{ t("COLLAB_APPROVE") }}</a-button><a-button danger @click="handleApproval(item, false)">{{ t("COLLAB_REJECT") }}</a-button></a-space></div></article><a-empty v-if="!approvals.length" :description="t('COLLAB_NO_APPROVALS')" /></div>
          </a-tab-pane>

          <a-tab-pane v-if="can('tickets.manage')" key="tickets" :tab="t('COLLAB_SUPPORT_TICKETS')">
            <div class="stack-list"><SupportTicketCard v-for="item in tickets" :key="item.id" :ticket="item" staff @refreshed="loadAll" /><a-empty v-if="!tickets.length" :description="t('COLLAB_NO_TICKETS')" /></div>
          </a-tab-pane>

          <a-tab-pane v-if="can('audit.view')" key="audit" :tab="t('COLLAB_AUDIT')">
            <div class="audit-list"><article v-for="item in audits" :key="item.id" class="audit-row"><span class="audit-dot"></span><div><strong>{{ item.actorName || t("COLLAB_SYSTEM") }}</strong><p>{{ item.action }} · {{ item.target }}</p></div><time>{{ new Date(item.createdAt).toLocaleString() }}</time></article><a-empty v-if="!audits.length" :description="t('COLLAB_NO_AUDIT')" /></div>
          </a-tab-pane>

          <a-tab-pane v-if="can('social.moderate')" key="moderation" tab="聊天监管">
            <div class="moderation-head"><div><h3>平台聊天监管台</h3><p>完整列出公共聊天、所有已建立的私聊和全部群聊；点开即可按普通聊天方式查看保留期内上下文，访问和处置都会写入审计日志。</p></div><a-segmented v-model:value="moderationSection" :options="[{label:`会话 ${moderationConversations.length}`,value:'messages'},{label:`举报 ${socialReports.length}`,value:'reports'},{label:`处罚 ${socialBans.length + suspendedGroups.length}`,value:'bans'},{label:`申诉 ${socialAppeals.length}`,value:'appeals'}]" /></div>
            <template v-if="moderationSection === 'messages'">
              <div class="moderation-conversation-browser surface">
                <aside class="moderation-directory">
                  <div class="moderation-directory-head">
                    <div><strong>全部聊天</strong><small>群聊 {{ moderationConversations.filter((item) => item.kind === 'group').length }} · 私聊 {{ moderationConversations.filter((item) => item.kind === 'private').length }}</small></div>
                    <a-button type="text" :icon="h(ReloadOutlined)" :loading="loading" title="刷新会话目录" @click="loadAll" />
                  </div>
                  <a-segmented v-model:value="moderationConversationKind" block :options="[{label:'全部',value:''},{label:'私聊',value:'private'},{label:'群聊',value:'group'}]" />
                  <div class="moderation-conversation-list">
                    <button v-for="conversation in filteredModerationConversations" :key="conversation.id" class="moderation-conversation-item" :class="{ active: conversation.id === activeModerationConversationId }" @click="openModerationConversation(conversation.id)">
                      <span class="conversation-icon"><GlobalOutlined v-if="conversation.kind === 'public'" /><UserOutlined v-else-if="conversation.kind === 'private'" /><TeamOutlined v-else /></span>
                      <span class="conversation-copy"><span><strong>{{ conversation.title }}</strong><a-tag v-if="conversation.groupSuspended" color="red">已封群</a-tag></span><small>{{ conversation.subtitle }}</small></span>
                      <span class="conversation-count">{{ conversation.messageCount }}</span>
                    </button>
                    <a-empty v-if="!filteredModerationConversations.length" description="暂无此类会话" />
                  </div>
                </aside>

                <section class="moderation-thread">
                  <header v-if="activeModerationConversation" class="moderation-thread-head">
                    <div><span class="conversation-icon"><GlobalOutlined v-if="activeModerationConversation.kind === 'public'" /><UserOutlined v-else-if="activeModerationConversation.kind === 'private'" /><TeamOutlined v-else /></span><span><strong>{{ activeModerationConversation.title }}</strong><small>{{ activeModerationConversation.subtitle }} · 当前保留 {{ moderationThread.length }} 条消息</small></span></div>
                    <span class="thread-head-actions"><a-button :icon="h(ReloadOutlined)" :loading="moderationThreadLoading" @click="openModerationConversation(activeModerationConversation.id)">刷新上下文</a-button><a-button v-if="activeModerationConversation.kind === 'group'" :icon="h(WarningOutlined)" @click="warnActiveGroup">警告全群</a-button><a-button v-if="activeModerationConversation.kind === 'group'" danger type="primary" :disabled="activeModerationConversation.groupSuspended" :icon="h(StopOutlined)" @click="suspendActiveGroup">{{ activeModerationConversation.groupSuspended ? '群聊已封禁' : '封禁群聊' }}</a-button></span>
                  </header>
                  <div ref="moderationThreadPane" class="moderation-thread-messages" :class="{ loading: moderationThreadLoading }">
                    <a-spin v-if="moderationThreadLoading" />
                    <template v-else-if="moderationThread.length">
                      <article v-for="item in moderationThread" :key="item.id" class="moderation-chat-message" :class="moderationMessageSide(item)">
                        <span class="avatar">{{ item.senderName.slice(0, 1).toUpperCase() }}</span>
                        <div class="moderation-chat-body">
                          <div class="moderation-chat-meta"><strong>{{ item.senderName }}</strong><small>{{ item.senderUuid }}</small><time>{{ dayjs(item.createdAt).format('MM-DD HH:mm:ss') }}</time></div>
                          <div class="moderation-chat-bubble" :class="{ recalled: item.recalledAt }">
                            <span v-if="item.recalledAt">该消息已被撤回</span>
                            <template v-else><p v-if="item.content">{{ item.content }}</p><div v-if="item.fileTransfer" class="moderation-file-meta"><FileOutlined /><span><strong>{{ item.fileTransfer.fileName }}</strong><small>{{ t("SOCIAL_P2P_MODERATION_METADATA") }} · {{ formatPeerFileSize(item.fileTransfer.fileSize) }} · {{ item.fileTransfer.status }}</small></span></div><div v-if="item.mediaUrls?.length" class="moderation-media"><template v-for="url in item.mediaUrls" :key="url"><video v-if="isVideoUrl(url)" :src="url" controls preload="metadata" playsinline /><a-image v-else :src="url" /></template></div></template>
                          </div>
                          <div class="moderation-chat-actions"><a-button size="small" type="text" :disabled="item.canModerateTarget === false" :title="moderationActionTitle(item)" :icon="h(WarningOutlined)" @click="openWarning(contextualMessage(item))">警告用户</a-button><a-button size="small" type="text" danger :disabled="item.canModerateTarget === false" :title="moderationActionTitle(item)" :icon="h(StopOutlined)" @click="openMessageBan(contextualMessage(item))">封禁账号</a-button></div>
                        </div>
                      </article>
                    </template>
                    <a-empty v-else description="这个会话当前没有保留中的消息" />
                  </div>
                </section>
              </div>
            </template>
            <div v-if="moderationSection === 'reports'" class="moderation-list"><article v-for="item in socialReports" :key="item.id" class="moderation-row"><div class="moderation-main"><div class="moderation-title"><strong>{{ item.targetUserName }}</strong><a-tag color="orange">{{ item.category }}</a-tag><span>举报人：{{ item.reporterName }}</span></div><blockquote>{{ evidenceText(item) }}</blockquote><p>{{ item.details || '举报人未填写补充说明' }}</p><time>{{ new Date(item.createdAt).toLocaleString() }}</time></div><a-space><a-button :disabled="item.canModerateTarget === false" :title="moderationActionTitle(item)" @click="rejectReport(item)">驳回</a-button><a-button type="primary" danger :disabled="item.canModerateTarget === false" :title="moderationActionTitle(item)" :icon="h(StopOutlined)" @click="openBan(item)">处罚</a-button></a-space></article><a-empty v-if="!socialReports.length" description="暂无待处理举报" /></div>
            <div v-else-if="moderationSection === 'bans'" class="moderation-list"><article v-for="item in socialBans" :key="item.id" class="moderation-row"><div class="moderation-main"><div class="moderation-title"><strong>{{ item.userName }}</strong><a-tag color="red">社交账号 · {{ item.expiresAt ? '临时封禁' : '永久封禁' }}</a-tag></div><p>{{ item.reason }}</p><time>{{ item.expiresAt ? `到期：${new Date(item.expiresAt).toLocaleString()}` : '不自动到期' }}</time></div><a-button :disabled="item.canModerateTarget === false" :title="moderationActionTitle(item)" :icon="h(SafetyCertificateOutlined)" @click="liftBan(item)">解除</a-button></article><article v-for="group in suspendedGroups" :key="group.id" class="moderation-row"><div class="moderation-main"><div class="moderation-title"><strong>{{ group.name }}</strong><a-tag color="volcano">群聊封禁</a-tag><span>群号：{{ group.groupNumber }}</span></div><p>{{ group.suspensionReason }}</p><time>{{ group.suspendedUntil ? `到期：${new Date(group.suspendedUntil).toLocaleString()}` : '不自动到期' }}</time></div><a-button :icon="h(SafetyCertificateOutlined)" @click="liftGroupSuspension(group)">解除封群</a-button></article><a-empty v-if="!socialBans.length && !suspendedGroups.length" description="暂无生效中的处罚" /></div>
            <div v-else-if="moderationSection === 'appeals'" class="moderation-list"><article v-for="item in socialAppeals" :key="item.id" class="moderation-row"><div class="moderation-main"><div class="moderation-title"><strong>{{ item.userName }}</strong><a-tag color="blue">待审申诉</a-tag></div><p>{{ item.content }}</p><time>{{ new Date(item.createdAt).toLocaleString() }}</time></div><a-space><a-button :disabled="item.canModerateTarget === false" :title="moderationActionTitle(item)" @click="handleAppeal(item, false)">维持处罚</a-button><a-button type="primary" :disabled="item.canModerateTarget === false" :title="moderationActionTitle(item)" @click="handleAppeal(item, true)">通过并解封</a-button></a-space></article><a-empty v-if="!socialAppeals.length" description="暂无待审申诉" /></div>
          </a-tab-pane>
        </a-tabs>
      </section>

      <a-modal v-model:open="showRoleModal" :title="editingRole ? t('COLLAB_EDIT_ROLE') : t('COLLAB_NEW_ROLE')" @ok="saveRole">
        <a-form layout="vertical"><a-form-item :label="t('COLLAB_ROLE_NAME')"><a-input v-model:value="roleForm.name" /></a-form-item><a-form-item :label="t('COLLAB_DESCRIPTION')"><a-textarea v-model:value="roleForm.description" /></a-form-item><a-form-item :label="t('COLLAB_PERMISSIONS')"><a-checkbox-group v-model:value="roleForm.permissions" class="permission-checks"><a-checkbox v-for="item in permissionCatalog" :key="item" :value="item">{{ permissionLabel(item) }}</a-checkbox></a-checkbox-group></a-form-item></a-form>
      </a-modal>
      <a-modal v-model:open="showBanModal" title="执行社交封禁" @ok="createBan"><a-form layout="vertical"><a-alert type="warning" show-icon :message="`处罚账号：${banForm.userName}`" /><a-form-item label="封禁时长"><a-select v-model:value="banForm.durationMs" :options="[{label:'1 小时',value:3600000},{label:'1 天',value:86400000},{label:'7 天',value:604800000},{label:'30 天',value:2592000000},{label:'永久封禁',value:0}]" /></a-form-item><a-form-item label="处罚原因"><a-textarea v-model:value="banForm.reason" :rows="5" :maxlength="1000" show-count /></a-form-item></a-form></a-modal>
      <a-modal v-model:open="showWarningModal" title="发送监管警告" @ok="sendWarning"><a-form layout="vertical"><a-alert type="warning" show-icon :message="`警告对象：${warningForm.targetName}`" :description="warningForm.targetType === 'group' ? '警告会发送给当前全部群成员。' : '警告会直接显示在该用户的社交页面。'" /><a-form-item label="警告内容"><a-textarea v-model:value="warningForm.content" :rows="5" :maxlength="1000" show-count /></a-form-item></a-form></a-modal>
      <a-modal v-model:open="showGroupBanModal" title="封禁群聊" @ok="suspendGroup"><a-form layout="vertical"><a-alert type="warning" show-icon :message="`暂停群聊：${groupBanForm.groupName}`" description="群聊和历史数据会保留，但成员无法继续发言或审批新成员；解除后可恢复。" /><a-form-item label="封禁时长"><a-select v-model:value="groupBanForm.durationMs" :options="[{label:'1 小时',value:3600000},{label:'1 天',value:86400000},{label:'7 天',value:604800000},{label:'30 天',value:2592000000},{label:'永久封禁',value:0}]" /></a-form-item><a-form-item label="封群原因"><a-textarea v-model:value="groupBanForm.reason" :rows="5" :maxlength="1000" show-count /></a-form-item></a-form></a-modal>
    </template>
  </CardPanel>
</template>

<style scoped lang="scss">
.collab-admin { padding: 24px; min-height: 620px; }
.page-head, .section-bar, .role-top, .workflow-row { display: flex; align-items: center; justify-content: space-between; gap: 18px; }
.page-head h2 { margin: 3px 0 5px; font-size: 24px; } .page-head p, .section-bar p, .surface p { margin: 0; color: var(--text-muted); }
.eyebrow { color: var(--accent-primary); font-size: 12px; font-weight: 700; text-transform: uppercase; }
.summary-strip { display: grid; grid-template-columns: repeat(4, 1fr); margin: 22px 0 10px; border: 1px solid var(--border-subtle); background: var(--surface-card); backdrop-filter: blur(14px); }
.summary-strip div { padding: 16px 20px; border-right: 1px solid var(--border-subtle); } .summary-strip div:last-child { border: 0; }
.summary-strip strong, .summary-strip span { display: block; } .summary-strip strong { font-size: 22px; } .summary-strip span { color: var(--text-muted); font-size: 12px; }
.workspace-tabs { margin-top: 6px; } .section-bar { margin-bottom: 16px; } .section-bar h3, .staff-form h3 { margin: 0 0 4px; }
.workspace-tabs :deep(.ant-tabs-tab) { color: var(--text-secondary) !important; opacity: .9; } .workspace-tabs :deep(.ant-tabs-tab-active .ant-tabs-tab-btn) { color: var(--accent-primary) !important; opacity: 1; }
.surface { border: 1px solid var(--border-subtle); background: var(--surface-card); backdrop-filter: saturate(145%) blur(16px); box-shadow: inset 0 1px rgba(255,255,255,.08); }
.surface strong, .section-bar h3, .staff-form h3 { color: var(--text-primary); }
.role-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 12px; } .role-card { padding: 17px; min-height: 150px; } .role-card > p { margin: 10px 0 14px; }
.role-top > div { display: flex; align-items: center; gap: 8px; } .permission-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.staff-layout { display: grid; grid-template-columns: minmax(280px, 360px) minmax(0, 1fr); gap: 18px; } .staff-form { padding: 18px; } .full { width: 100%; } .save-button { margin-top: 18px; }
.staff-list, .stack-list { display: flex; flex-direction: column; gap: 10px; } .staff-row { display: flex; align-items: center; gap: 12px; padding: 13px; }
.avatar { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 50%; color: var(--accent-primary); background: var(--accent-soft); font-weight: 700; }
.staff-main { flex: 1; min-width: 0; } .staff-main strong, .staff-main span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .staff-main span { color: var(--text-muted); font-size: 12px; }
.workflow-row { padding: 16px; align-items: flex-start; } .workflow-row > div:first-child { min-width: 0; } .workflow-row span { display: block; color: var(--text-muted); font-size: 12px; } .workflow-row p { margin-top: 7px; }
.workflow-actions { display: flex; align-items: flex-end; flex-direction: column; gap: 10px; flex-shrink: 0; }
.audit-list { padding-left: 8px; } .audit-row { position: relative; display: grid; grid-template-columns: 14px 1fr auto; gap: 10px; padding: 12px 0; border-bottom: 1px solid var(--border-subtle); } .audit-dot { width: 8px; height: 8px; margin-top: 6px; border-radius: 50%; background: var(--accent-primary); } .audit-row p { margin: 2px 0 0; color: var(--text-muted); } .audit-row time { color: var(--text-muted); font-size: 12px; }
.permission-checks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.moderation-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; } .moderation-head h3 { margin: 0 0 4px; } .moderation-head p { margin: 0; color: var(--text-muted); }
.moderation-list { display: flex; flex-direction: column; gap: 10px; } .moderation-row { display: flex; align-items: center; justify-content: space-between; gap: 18px; padding: 16px 2px; border-bottom: 1px solid var(--border-subtle); } .moderation-main { min-width: 0; flex: 1; } .moderation-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; } .moderation-title span, .moderation-main time { color: var(--text-muted); font-size: 12px; } .moderation-main blockquote { margin: 10px 0 6px; padding: 9px 12px; border-left: 3px solid var(--accent-primary); background: var(--surface-elevated, var(--surface-card)); white-space: pre-wrap; word-break: break-word; } .moderation-main p { margin: 4px 0; color: var(--text-secondary); }
.moderation-conversation-browser { display: grid; grid-template-columns: minmax(270px, 320px) minmax(0, 1fr); height: min(680px, calc(100vh - 260px)); min-height: 540px; overflow: hidden; }
.moderation-directory { display: flex; min-width: 0; flex-direction: column; border-right: 1px solid var(--border-subtle); background: color-mix(in srgb, var(--surface-card) 78%, transparent); }
.moderation-directory-head, .moderation-thread-head, .moderation-thread-head > div, .thread-head-actions { display: flex; align-items: center; gap: 10px; }
.moderation-directory-head { justify-content: space-between; padding: 16px; }
.moderation-directory-head strong, .moderation-directory-head small, .moderation-thread-head strong, .moderation-thread-head small { display: block; }
.moderation-directory-head small, .moderation-thread-head small { margin-top: 2px; color: var(--text-muted); font-size: 12px; }
.moderation-directory :deep(.ant-segmented) { margin: 0 14px 12px; }
.moderation-conversation-list { min-height: 0; overflow-y: auto; border-top: 1px solid var(--border-subtle); }
.moderation-conversation-item { display: grid; grid-template-columns: 40px minmax(0, 1fr) auto; align-items: center; width: 100%; gap: 10px; padding: 12px 14px; border: 0; border-bottom: 1px solid var(--border-subtle); color: var(--text-primary); background: transparent; text-align: left; cursor: pointer; }
.moderation-conversation-item:hover { background: var(--surface-elevated, var(--accent-soft)); }
.moderation-conversation-item.active { background: var(--accent-soft); box-shadow: inset 3px 0 var(--accent-primary); }
.conversation-icon { display: grid; place-items: center; width: 38px; height: 38px; flex: 0 0 38px; border-radius: 50%; color: var(--accent-primary); background: var(--accent-soft); font-size: 17px; }
.conversation-copy { min-width: 0; }
.conversation-copy > span { display: flex; align-items: center; min-width: 0; gap: 5px; }
.conversation-copy strong, .conversation-copy small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.conversation-copy small, .conversation-count { color: var(--text-muted); font-size: 12px; }
.conversation-count { min-width: 24px; padding: 2px 6px; border-radius: 10px; background: var(--surface-elevated, var(--surface-card)); text-align: center; }
.moderation-thread { display: flex; min-width: 0; min-height: 0; flex-direction: column; }
.moderation-thread-head { justify-content: space-between; min-height: 72px; padding: 12px 16px; border-bottom: 1px solid var(--border-subtle); background: color-mix(in srgb, var(--surface-card) 84%, transparent); }
.moderation-thread-head > div { min-width: 0; }
.moderation-thread-head > div > span:last-child { min-width: 0; }
.moderation-thread-head strong, .moderation-thread-head small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.thread-head-actions { flex-wrap: wrap; justify-content: flex-end; }
.moderation-thread-messages { display: flex; min-height: 0; flex: 1; flex-direction: column; gap: 16px; overflow-y: auto; padding: 20px; background: color-mix(in srgb, var(--surface-elevated, var(--surface-card)) 68%, transparent); }
.moderation-thread-messages.loading, .moderation-thread-messages > .ant-empty, .moderation-thread-messages > .ant-spin { align-items: center; justify-content: center; }
.moderation-thread-messages > .ant-empty, .moderation-thread-messages > .ant-spin { display: flex; min-height: 100%; flex-direction: column; }
.moderation-chat-message { display: flex; align-items: flex-start; width: min(82%, 780px); gap: 10px; }
.moderation-chat-message.side-b { align-self: flex-end; flex-direction: row-reverse; }
.moderation-chat-body { min-width: 0; }
.moderation-chat-message.side-b .moderation-chat-body { display: flex; align-items: flex-end; flex-direction: column; }
.moderation-chat-meta { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; margin-bottom: 5px; }
.moderation-chat-meta small, .moderation-chat-meta time { color: var(--text-muted); font-size: 11px; }
.moderation-chat-bubble { padding: 11px 13px; border: 1px solid var(--border-subtle); background: var(--surface-card); box-shadow: 0 4px 18px rgba(0,0,0,.05); word-break: break-word; }
.moderation-chat-message.side-b .moderation-chat-bubble { background: var(--accent-soft); }
.moderation-chat-bubble p { margin: 0; white-space: pre-wrap; }
.moderation-chat-bubble.recalled { color: var(--text-muted); font-style: italic; }
.moderation-chat-actions { display: flex; flex-wrap: wrap; gap: 2px; margin-top: 3px; opacity: .78; }
.moderation-chat-message.side-b .moderation-chat-actions { justify-content: flex-end; }
.moderation-file-meta { display: grid; grid-template-columns: 30px minmax(0, 1fr); align-items: center; gap: 8px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border-subtle); }
.moderation-file-meta > svg { color: var(--accent-primary, var(--color-primary)); font-size: 18px; }
.moderation-file-meta strong, .moderation-file-meta small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.moderation-file-meta small { color: var(--text-muted); font-size: 11px; }
.moderation-media { display: grid; grid-template-columns: repeat(4, minmax(0, 160px)); gap: 7px; margin-top: 10px; }
.moderation-media :deep(.ant-image), .moderation-media video { display: block; width: 100%; aspect-ratio: 4 / 3; overflow: hidden; background: #000; }
.moderation-media :deep(.ant-image-img), .moderation-media video { width: 100%; height: 100%; object-fit: cover; }
@media (max-width: 800px) { .collab-admin { padding: 16px; } .page-head, .section-bar, .workflow-row { align-items: stretch; flex-direction: column; } .summary-strip { grid-template-columns: repeat(2, 1fr); } .summary-strip div:nth-child(2) { border-right: 0; } .staff-layout { grid-template-columns: 1fr; } .workflow-actions { align-items: flex-start; } .permission-checks { grid-template-columns: 1fr; } .role-grid { grid-template-columns: minmax(0, 1fr); } .audit-row { grid-template-columns: 14px minmax(0, 1fr); } .audit-row time { grid-column: 2; } }
@media (max-width: 800px) { .moderation-head, .moderation-row { align-items: stretch; flex-direction: column; } .moderation-head :deep(.ant-segmented-group) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); } .moderation-row > .ant-space { display: flex; flex-wrap: wrap; align-self: stretch; } .moderation-conversation-browser { grid-template-columns: minmax(0, 1fr); height: auto; min-height: 0; } .moderation-directory { max-height: 310px; border-right: 0; border-bottom: 1px solid var(--border-subtle); } .moderation-thread { min-height: 560px; } .moderation-thread-head { align-items: stretch; flex-direction: column; } .thread-head-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); justify-content: stretch; } .thread-head-actions .ant-btn:first-child:last-child, .thread-head-actions .ant-btn:first-child:nth-last-child(3) { grid-column: 1 / -1; } .thread-head-actions .ant-btn { width: 100%; height: auto; min-height: 34px; white-space: normal; } .moderation-thread-messages { min-height: 470px; max-height: 65vh; padding: 14px 10px; } .moderation-chat-message { width: 94%; } .moderation-chat-meta small { display: none; } .moderation-media { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>

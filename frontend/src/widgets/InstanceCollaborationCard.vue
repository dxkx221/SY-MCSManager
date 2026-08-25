<script setup lang="ts">
import { t } from "@/lang/i18n";
import { userInfoApi } from "@/services/apis";
import { queryUsername } from "@/services/apis/user";
import { router } from "@/config/router";
import {
  createCollaborationInvite,
  deleteInstanceMember,
  getCollaborationCatalog,
  handleCollaborationInvite,
  listCollaborationInvites,
  listCollaborationNotifications,
  listInstanceMembers,
  readCollaborationNotification,
  updateInstanceMember,
  type CollaborationInviteItem,
  type InstanceMemberItem,
  type NotificationItem
} from "@/services/apis/collaboration";
import { useAppStateStore } from "@/stores/useAppStateStore";
import { reportErrorMsg } from "@/tools/validator";
import type { LayoutCard } from "@/types";
import type { UserInstance } from "@/types/user";
import { BellOutlined, CheckCircleOutlined, DeleteOutlined, LoginOutlined, ReloadOutlined, TeamOutlined } from "@ant-design/icons-vue";
import { message, Modal } from "ant-design-vue";
import dayjs, { type Dayjs } from "dayjs";
import { computed, h, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";

defineProps<{ card: LayoutCard }>();
const { state } = useAppStateStore();
const route = useRoute();
const activeTab = ref("members");
const loading = ref(false);
const instances = ref<UserInstance[]>([]);
const ownedMembers = ref<InstanceMemberItem[]>([]);
const sharedMembers = ref<InstanceMemberItem[]>([]);
const invites = ref<CollaborationInviteItem[]>([]);
const notifications = ref<NotificationItem[]>([]);
const rolePermissions = ref<Record<string, string[]>>({});
const showInvite = ref(false);
const inviteForm = ref({ userName: "", instanceKey: "", role: "viewer", expiresAt: undefined as Dayjs | undefined });
const checkingUser = ref(false);
const matchedUser = ref<{ uuid: string; userName: string }>();

const roleLabels: Record<string, string> = { manager: "COLLAB_ROLE_MANAGER", operator: "COLLAB_ROLE_OPERATOR", developer: "COLLAB_ROLE_DEVELOPER", viewer: "COLLAB_ROLE_VIEWER", support: "COLLAB_ROLE_SUPPORT" };
const selectedInstance = computed(() => instances.value.find((item) => `${item.daemonId}:${item.instanceUuid}` === inviteForm.value.instanceKey));
const ownedInstances = computed(() => instances.value.filter((item) => !item.collaborationOwnerUuid));
const receivedInvites = computed(() => invites.value.filter((item) => item.targetUuid === state.userInfo?.uuid));
const sentInvites = computed(() => invites.value.filter((item) => item.ownerUuid === state.userInfo?.uuid));
const unreadCount = computed(() => notifications.value.filter((item) => !item.read).length);
const viewMode = computed<"members" | "shared" | "inbox">(() => route.path.endsWith("/shared") ? "shared" : route.path.endsWith("/inbox") ? "inbox" : "members");
const pageTitle = computed(() => viewMode.value === "shared" ? "共享给我的实例" : viewMode.value === "inbox" ? "邀请与通知" : "我的实例协作");
const pageDescription = computed(() => viewMode.value === "shared" ? "集中查看他人授权给你的实例，并直接进入控制台。" : viewMode.value === "inbox" ? "处理协作邀请并查看与实例协作有关的系统通知。" : "管理你拥有的实例成员、角色权限和有效期。" );

watch(viewMode, (mode) => { activeTab.value = mode === "inbox" ? "invites" : mode; }, { immediate: true });

async function loadAll() {
  loading.value = true;
  try {
    const [me, members, inviteList, noticeList, catalog] = await Promise.all([
      userInfoApi().execute({ params: { advanced: true }, forceRequest: true }),
      listInstanceMembers().execute({ forceRequest: true }),
      listCollaborationInvites().execute({ forceRequest: true }),
      listCollaborationNotifications().execute({ forceRequest: true }),
      getCollaborationCatalog().execute({ forceRequest: true })
    ]);
    instances.value = me.value?.instances || [];
    ownedMembers.value = members.value?.owned || [];
    sharedMembers.value = members.value?.shared || [];
    invites.value = inviteList.value || [];
    notifications.value = noticeList.value || [];
    rolePermissions.value = catalog.value?.instanceRoles || {};
  } catch (error: any) { reportErrorMsg(error); }
  finally { loading.value = false; }
}

async function sendInvite() {
  const instance = selectedInstance.value;
  if (!instance || !inviteForm.value.userName.trim()) return message.warning(t("COLLAB_COMPLETE_INVITE"));
  if (!matchedUser.value || matchedUser.value.userName !== inviteForm.value.userName.trim()) {
    const valid = await verifyInviteUser();
    if (!valid) return;
  }
  try {
    await createCollaborationInvite().execute({ data: {
      userName: inviteForm.value.userName.trim(), daemonId: instance.daemonId, instanceUuid: instance.instanceUuid,
      role: inviteForm.value.role, permissions: rolePermissions.value[inviteForm.value.role] || [], expiresAt: inviteForm.value.expiresAt?.valueOf() || 0
    } });
    message.success(t("COLLAB_INVITE_SENT"));
    showInvite.value = false;
    inviteForm.value = { userName: "", instanceKey: "", role: "viewer", expiresAt: undefined };
    matchedUser.value = undefined;
    await loadAll();
  } catch (error: any) { reportErrorMsg(error); }
}

async function verifyInviteUser() {
  const username = inviteForm.value.userName.trim();
  matchedUser.value = undefined;
  if (!username) return false;
  checkingUser.value = true;
  try {
    const result = await queryUsername().execute({ params: { username }, forceRequest: true });
    if (!result.value?.uuid || !result.value.userName) {
      message.warning(t("COLLAB_INVITE_USER_NOT_FOUND"));
      return false;
    }
    if (result.value.uuid === state.userInfo?.uuid) {
      message.warning(t("COLLAB_CANNOT_INVITE_SELF"));
      return false;
    }
    matchedUser.value = { uuid: result.value.uuid, userName: result.value.userName };
    return true;
  } catch (error: any) {
    reportErrorMsg(error);
    return false;
  } finally {
    checkingUser.value = false;
  }
}

function clearMatchedUser() {
  if (matchedUser.value?.userName !== inviteForm.value.userName.trim()) matchedUser.value = undefined;
}

function openSharedInstance(item: InstanceMemberItem) {
  router.push({ path: "/instances/terminal", query: { daemonId: item.daemonId, instanceId: item.instanceUuid } });
}

function inviteInstanceName(item: CollaborationInviteItem) {
  return instances.value.find((instance) => instance.daemonId === item.daemonId && instance.instanceUuid === item.instanceUuid)?.nickname || item.instanceUuid;
}

async function handleInvite(item: CollaborationInviteItem, accept: boolean) {
  try { await handleCollaborationInvite(item.id)().execute({ data: { accept } }); await loadAll(); }
  catch (error: any) { reportErrorMsg(error); }
}

async function changeMember(item: InstanceMemberItem, role: string) {
  try { await updateInstanceMember(item.id)().execute({ data: { role, permissions: rolePermissions.value[role] || [] } }); await loadAll(); }
  catch (error: any) { reportErrorMsg(error); }
}

async function toggleMember(item: InstanceMemberItem, active: boolean | string | number) {
  try { await updateInstanceMember(item.id)().execute({ data: { active: Boolean(active) } }); await loadAll(); }
  catch (error: any) { reportErrorMsg(error); }
}

function removeMember(item: InstanceMemberItem) {
  Modal.confirm({ title: t("COLLAB_REMOVE_MEMBER"), content: t("COLLAB_REMOVE_MEMBER_CONFIRM"), async onOk() { try { await deleteInstanceMember(item.id)().execute(); await loadAll(); } catch (error: any) { reportErrorMsg(error); } } });
}

async function readNotice(item: NotificationItem) {
  if (item.read) return;
  try { await readCollaborationNotification(item.id)().execute(); await loadAll(); }
  catch (error: any) { reportErrorMsg(error); }
}

onMounted(loadAll);
</script>

<template>
  <CardPanel :padding="false">
    <template #body>
      <section class="collab-user">
        <header class="page-head">
          <div><span class="eyebrow">{{ t("COLLAB_SHARED_OPERATIONS") }}</span><h2>{{ pageTitle }}</h2><p>{{ pageDescription }}</p></div>
          <a-space><a-button :icon="h(ReloadOutlined)" :loading="loading" @click="loadAll"/><a-button v-if="viewMode === 'members'" type="primary" :icon="h(TeamOutlined)" @click="showInvite = true">{{ t("COLLAB_INVITE_MEMBER") }}</a-button></a-space>
        </header>

        <div v-if="viewMode === 'members'" class="summary-strip compact-summary">
          <div><strong>{{ ownedMembers.length }}</strong><span>{{ t("COLLAB_MANAGED_MEMBERS") }}</span></div>
          <div><strong>{{ ownedInstances.length }}</strong><span>我拥有的实例</span></div>
        </div>
        <div v-else-if="viewMode === 'shared'" class="summary-strip compact-summary">
          <div><strong>{{ sharedMembers.length }}</strong><span>{{ t("COLLAB_SHARED_WITH_ME") }}</span></div>
          <div><strong>{{ new Set(sharedMembers.map(item => item.ownerUuid)).size }}</strong><span>协作所有者</span></div>
        </div>
        <div v-else class="summary-strip inbox-summary">
          <div><strong>{{ receivedInvites.filter(item => item.status === 'pending').length }}</strong><span>{{ t("COLLAB_PENDING_INVITES") }}</span></div>
          <div><strong>{{ unreadCount }}</strong><span>{{ t("COLLAB_UNREAD_NOTICES") }}</span></div>
          <div><strong>{{ sentInvites.filter(item => item.status === 'pending').length }}</strong><span>等待对方处理</span></div>
        </div>

        <a-tabs v-if="viewMode === 'members'" v-model:active-key="activeTab" class="workspace-tabs">
          <a-tab-pane key="members" :tab="t('COLLAB_INSTANCE_MEMBERS')">
            <div class="section-title"><h3>{{ t("COLLAB_PEOPLE_WITH_ACCESS") }}</h3><p>{{ t("COLLAB_PEOPLE_WITH_ACCESS_DESC") }}</p></div>
            <div class="member-grid">
              <article v-for="item in ownedMembers" :key="item.id" class="surface member-card">
                <div class="member-head"><div class="avatar">{{ item.memberUuid.slice(0, 2).toUpperCase() }}</div><div><strong>{{ item.memberName || item.memberUuid }}</strong><span>{{ item.instanceName || item.instanceUuid }}</span></div><a-switch :checked="item.active" @change="(value: boolean | string | number) => toggleMember(item, value)" /></div>
                <div class="member-controls"><a-select :value="item.role" :options="Object.keys(rolePermissions).filter(role => role !== 'owner').map(role => ({ value: role, label: t(roleLabels[role] || role) }))" @change="(role) => role && changeMember(item, String(role))"/><a-button danger type="text" :icon="h(DeleteOutlined)" @click="removeMember(item)">{{ t("COLLAB_REMOVE") }}</a-button></div>
                <time v-if="item.expiresAt">{{ t("COLLAB_EXPIRES_AT", { time: new Date(item.expiresAt).toLocaleString() }) }}</time>
              </article>
              <a-empty v-if="!ownedMembers.length" :description="t('COLLAB_NO_MEMBERS')" />
            </div>
          </a-tab-pane>
        </a-tabs>

        <div v-else-if="viewMode === 'shared'" class="shared-section"><div class="section-title"><h3>{{ t("COLLAB_SHARED_INSTANCES") }}</h3><p>只有仍在有效期且未被停用的授权会出现在这里。</p></div><div class="shared-list"><article v-for="item in sharedMembers" :key="item.id" class="surface shared-row"><div><strong>{{ instances.find(instance => instance.daemonId === item.daemonId && instance.instanceUuid === item.instanceUuid)?.nickname || item.instanceName || item.instanceUuid }}</strong><span>{{ item.ownerName || item.ownerUuid }} · {{ t(roleLabels[item.role] || item.role) }}</span></div><a-button type="primary" :icon="h(LoginOutlined)" @click="openSharedInstance(item)">{{ t("COLLAB_OPEN_INSTANCE") }}</a-button></article><a-empty v-if="!sharedMembers.length" description="暂无共享给你的实例" /></div></div>

        <a-tabs v-else v-model:active-key="activeTab" class="workspace-tabs">
          <a-tab-pane key="invites" :tab="t('COLLAB_INVITATIONS')">
            <div class="invite-columns">
              <div><div class="section-title"><h3>{{ t("COLLAB_RECEIVED") }}</h3></div><article v-for="item in receivedInvites" :key="item.id" class="surface invite-row"><div><strong>{{ inviteInstanceName(item) }}</strong><span>{{ t("COLLAB_INVITED_BY", { name: item.ownerName || item.ownerUuid }) }} · {{ t(roleLabels[item.role] || item.role) }}</span></div><div><a-tag>{{ t(`COLLAB_INVITE_STATUS_${item.status.toUpperCase()}`) }}</a-tag><a-space v-if="item.status === 'pending'"><a-button type="primary" @click="handleInvite(item, true)">{{ t("COLLAB_ACCEPT") }}</a-button><a-button @click="handleInvite(item, false)">{{ t("COLLAB_REJECT") }}</a-button></a-space><a-button v-else-if="item.status === 'approved'" type="link" @click="openSharedInstance(item)">{{ t("COLLAB_OPEN_INSTANCE") }}</a-button></div></article><a-empty v-if="!receivedInvites.length" :description="t('COLLAB_NO_INVITES')" /></div>
              <div><div class="section-title"><h3>{{ t("COLLAB_SENT") }}</h3></div><article v-for="item in sentInvites" :key="item.id" class="surface invite-row"><div><strong>{{ item.targetUserName }}</strong><span>{{ inviteInstanceName(item) }} · {{ t(roleLabels[item.role] || item.role) }}</span></div><a-tag>{{ t(`COLLAB_INVITE_STATUS_${item.status.toUpperCase()}`) }}</a-tag></article><a-empty v-if="!sentInvites.length" :description="t('COLLAB_NO_SENT_INVITES')" /></div>
            </div>
          </a-tab-pane>

          <a-tab-pane key="notifications"><template #tab><span><BellOutlined /> {{ t("COLLAB_NOTIFICATIONS") }} <a-badge v-if="unreadCount" :count="unreadCount" /></span></template><div class="notice-list"><button v-for="item in notifications" :key="item.id" class="notice-row" :class="{ unread: !item.read }" @click="readNotice(item)"><span class="notice-mark"></span><div><strong>{{ item.title }}</strong><p>{{ item.content }}</p></div><time>{{ new Date(item.createdAt).toLocaleString() }}</time></button><a-empty v-if="!notifications.length" :description="t('COLLAB_NO_NOTIFICATIONS')" /></div></a-tab-pane>
        </a-tabs>
      </section>

      <a-modal v-model:open="showInvite" :title="t('COLLAB_INVITE_MEMBER')" :ok-text="t('COLLAB_SEND_INVITE')" @ok="sendInvite">
        <a-form layout="vertical"><a-alert class="invite-help" type="info" show-icon :message="t('COLLAB_INVITE_FORM_HINT')"/><a-form-item :label="t('COLLAB_INSTANCE')" required><a-select v-model:value="inviteForm.instanceKey" :placeholder="t('COLLAB_SELECT_INSTANCE')" :options="ownedInstances.map(item => ({ value: `${item.daemonId}:${item.instanceUuid}`, label: item.nickname || item.instanceUuid }))" /></a-form-item><a-form-item :label="t('COLLAB_USERNAME')" required><a-input-search v-model:value="inviteForm.userName" :loading="checkingUser" :placeholder="t('COLLAB_USERNAME_EXACT_HINT')" :enter-button="t('COLLAB_VERIFY_USER')" @input="clearMatchedUser" @search="verifyInviteUser" /></a-form-item><a-alert v-if="matchedUser" class="matched-user" type="success" show-icon :icon="h(CheckCircleOutlined)" :message="t('COLLAB_USER_MATCHED', { name: matchedUser.userName })"/><a-form-item :label="t('COLLAB_ROLE')"><a-select v-model:value="inviteForm.role" :options="Object.keys(rolePermissions).filter(role => role !== 'owner').map(role => ({ value: role, label: t(roleLabels[role] || role) }))" /></a-form-item><a-form-item :label="t('COLLAB_ACCESS_EXPIRY')"><a-date-picker v-model:value="inviteForm.expiresAt" show-time class="full" :disabled-date="(date: Dayjs) => date.isBefore(dayjs(), 'day')" /></a-form-item><a-alert type="info" show-icon :message="t('COLLAB_PERMISSION_COUNT', { count: rolePermissions[inviteForm.role]?.length || 0 })" /></a-form>
      </a-modal>
    </template>
  </CardPanel>
</template>

<style scoped lang="scss">
.collab-user { padding: 24px; min-height: 620px; } .page-head { display: flex; align-items: center; justify-content: space-between; gap: 18px; } .page-head h2 { margin: 3px 0 5px; font-size: 24px; } .page-head p, .section-title p { margin: 0; color: var(--text-muted); } .eyebrow { color: var(--accent-primary); font-size: 12px; font-weight: 700; text-transform: uppercase; }
.summary-strip { display: grid; grid-template-columns: repeat(4, 1fr); margin: 22px 0 10px; border: 1px solid var(--border-subtle); background: var(--surface-card); backdrop-filter: blur(14px); } .summary-strip.compact-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); } .summary-strip.inbox-summary { grid-template-columns: repeat(3, minmax(0, 1fr)); } .summary-strip div { padding: 16px 20px; border-right: 1px solid var(--border-subtle); } .summary-strip div:last-child { border: 0; } .summary-strip strong, .summary-strip span { display: block; } .summary-strip strong { font-size: 22px; } .summary-strip span { color: var(--text-muted); font-size: 12px; }
.workspace-tabs { margin-top: 6px; } .section-title { margin-bottom: 14px; } .section-title h3 { margin: 0 0 4px; } .surface { border: 1px solid var(--border-subtle); background: var(--surface-card); backdrop-filter: saturate(145%) blur(16px); box-shadow: inset 0 1px rgba(255,255,255,.08); }
.workspace-tabs :deep(.ant-tabs-tab) { color: var(--text-secondary) !important; opacity: .9; } .workspace-tabs :deep(.ant-tabs-tab-active .ant-tabs-tab-btn) { color: var(--accent-primary) !important; opacity: 1; }
.surface strong, .section-title h3 { color: var(--text-primary); }
.member-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 12px; } .member-card { padding: 15px; } .member-head { display: grid; grid-template-columns: 42px minmax(0,1fr) auto; gap: 10px; align-items: center; } .avatar { display: grid; place-items: center; width: 42px; height: 42px; border-radius: 50%; background: var(--accent-soft); color: var(--accent-primary); font-weight: 700; } .member-head strong, .member-head span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .member-head span, .member-card time, .shared-row span, .invite-row span { color: var(--text-muted); font-size: 12px; } .member-controls { display: flex; justify-content: space-between; gap: 10px; margin-top: 14px; } .member-controls .ant-select { min-width: 130px; } .member-card time { display: block; margin-top: 9px; }
.shared-section { margin-top: 28px; } .shared-list, .notice-list { display: flex; flex-direction: column; gap: 9px; } .shared-row, .invite-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 14px; } .shared-row strong, .shared-row span, .invite-row strong, .invite-row span { display: block; }
.invite-columns { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 20px; } .invite-columns > div { min-width: 0; } .invite-row { margin-bottom: 9px; }
.notice-row { display: grid; grid-template-columns: 8px minmax(0,1fr) auto; gap: 12px; width: 100%; padding: 14px; color: inherit; text-align: left; border: 1px solid var(--border-subtle); background: var(--surface-card); cursor: pointer; } .notice-row.unread { border-color: var(--accent-primary); } .notice-mark { width: 7px; height: 7px; margin-top: 6px; border-radius: 50%; background: transparent; } .notice-row.unread .notice-mark { background: var(--accent-primary); } .notice-row p { margin: 4px 0 0; color: var(--text-muted); } .notice-row time { color: var(--text-muted); font-size: 12px; } .full { width: 100%; }
.invite-help, .matched-user { margin-bottom: 16px; }
@media (max-width: 800px) { .collab-user { padding: 16px; } .page-head { align-items: stretch; flex-direction: column; } .summary-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); } .summary-strip.inbox-summary { grid-template-columns: 1fr; } .summary-strip div:nth-child(2) { border-right: 0; } .summary-strip.inbox-summary div { border-right: 0; border-bottom: 1px solid var(--border-subtle); } .summary-strip.inbox-summary div:last-child { border-bottom: 0; } .invite-columns { grid-template-columns: 1fr; } .notice-row { grid-template-columns: 8px minmax(0,1fr); } .notice-row time { grid-column: 2; } }
</style>

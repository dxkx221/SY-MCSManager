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
  type NotificationItem,
  type RolePresetItem
} from "@/services/apis/collaboration";
import { useAppStateStore } from "@/stores/useAppStateStore";
import { reportErrorMsg } from "@/tools/validator";
import type { LayoutCard } from "@/types";
import type { UserInstance } from "@/types/user";
import { BellOutlined, CheckCircleOutlined, DeleteOutlined, LoginOutlined, ReloadOutlined, TeamOutlined } from "@ant-design/icons-vue";
import { message, Modal } from "ant-design-vue";
import dayjs, { type Dayjs } from "dayjs";
import { computed, h, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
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
const permissionCatalog = ref<string[]>([]);
const rolePresets = ref<RolePresetItem[]>([]);
const showInvite = ref(false);
const inviteForm = ref({ userName: "", instanceKey: "", role: "viewer", permissions: [] as string[], expiresAt: undefined as Dayjs | undefined });
const checkingUser = ref(false);
const sendingInvite = ref(false);
const pendingInvites = reactive(new Map<string, boolean>());
const matchedUser = ref<{ uuid: string; userName: string }>();

/** 权限项的中文名，用于自定义权限时的勾选面板。 */
const permissionLabels: Record<string, string> = {
  "instance.view": "查看实例",
  "instance.start": "启动实例",
  "instance.stop": "停止实例",
  "instance.restart": "重启实例",
  "instance.kill": "强制结束进程",
  "instance.command": "发送终端命令",
  "instance.files.view": "浏览与下载文件",
  "instance.files.edit": "上传 / 编辑 / 删除文件",
  "instance.config": "修改实例配置",
  "instance.mods": "管理模组与整合包",
  "instance.schedule": "管理计划任务",
  "instance.backup": "创建与恢复备份",
  "instance.members": "管理协作成员"
};

const permissionLabel = (permission: string) => permissionLabels[permission] || permission;
const allPermissions = computed(() => (permissionCatalog.value.length ? permissionCatalog.value : Object.keys(permissionLabels)));

function roleLabel(role: string) {
  const preset = rolePresets.value.find((item) => item.id === role);
  if (preset) return preset.label;
  return role in rolePermissions.value ? role : `${role}（自定义）`;
}

const roleOptions = computed(() =>
  (rolePresets.value.length ? rolePresets.value : [{ id: "full", label: "全部权限" }, { id: "viewer", label: "观察者" }, { id: "custom", label: "自定义" }]).map((item) => ({
    value: item.id,
    label: item.label
  }))
);
const instancesByKey = computed(() => new Map(
  instances.value.map((item) => [`${item.daemonId}:${item.instanceUuid}`, item])
));
const selectedInstance = computed(() => instancesByKey.value.get(inviteForm.value.instanceKey));
const ownedInstances = computed(() => instances.value.filter((item) => !item.collaborationOwnerUuid));
const receivedInvites = computed(() => invites.value.filter((item) => item.targetUuid === state.userInfo?.uuid));
const sentInvites = computed(() => invites.value.filter((item) => item.ownerUuid === state.userInfo?.uuid));
const unreadCount = computed(() => notifications.value.filter((item) => !item.read).length);
const viewMode = computed<"members" | "shared" | "inbox">(() => route.path.endsWith("/shared") ? "shared" : route.path.endsWith("/inbox") ? "inbox" : "members");
const pageTitle = computed(() => viewMode.value === "inbox" ? "邀请与通知" : "我的实例协作");
const pageDescription = computed(() => viewMode.value === "inbox" ? "处理协作邀请并查看与实例协作有关的系统通知。" : "管理你拥有的实例成员、角色权限和有效期。" );
const sharedOwnerCount = computed(() => new Set(sharedMembers.value.map((item) => item.ownerUuid)).size);

watch(viewMode, (mode) => { activeTab.value = mode === "inbox" ? "invites" : mode; }, { immediate: true });

let loadVersion = 0;

async function loadAll() {
  const version = ++loadVersion;
  loading.value = true;
  const mode = viewMode.value;
  function apply<T>(request: Promise<{ value: T | undefined }>, update: (value: T) => void) {
    return request.then(({ value }) => {
      if (version === loadVersion && value !== undefined) update(value);
    });
  }
  try {
    const tasks = [apply(userInfoApi().execute({ params: { advanced: true }, forceRequest: true }), (me) => {
      instances.value = me?.instances || [];
    })];
    if (mode !== "inbox") {
      tasks.push(apply(listInstanceMembers().execute({ forceRequest: true }), (members) => {
        ownedMembers.value = members.owned || [];
        sharedMembers.value = members.shared || [];
      }));
    }
    if (mode !== "shared") {
      tasks.push(apply(listCollaborationInvites().execute({ forceRequest: true }), (data) => {
        invites.value = data;
      }));
    }
    if (mode === "inbox") {
      tasks.push(apply(listCollaborationNotifications().execute({ forceRequest: true }), (data) => {
        notifications.value = data;
      }));
    }
    if (mode === "members") {
      tasks.push(apply(getCollaborationCatalog().execute({ forceRequest: true }), (catalog) => {
        rolePermissions.value = catalog.instanceRoles || {};
        permissionCatalog.value = catalog.instancePermissions || [];
        rolePresets.value = catalog.rolePresets || [];
      }));
    }
    const results = await Promise.allSettled(tasks);
    const failed = results.find((result) => result.status === "rejected");
    if (version === loadVersion && failed?.status === "rejected") reportErrorMsg(failed.reason);
  } finally {
    if (version === loadVersion) loading.value = false;
  }
}

async function sendInvite() {
  if (sendingInvite.value) return;
  const instance = selectedInstance.value;
  if (!instance || !inviteForm.value.userName.trim()) return message.warning(t("COLLAB_COMPLETE_INVITE"));
  sendingInvite.value = true;
  try {
    if (!matchedUser.value || matchedUser.value.userName !== inviteForm.value.userName.trim()) {
      const valid = await verifyInviteUser();
      if (!valid) return;
    }
    const role = inviteForm.value.role;
    const permissions = role === "custom" ? inviteForm.value.permissions : rolePermissions.value[role] || [];
    if (role === "custom" && !permissions.length) return message.warning("自定义权限至少选择一项");
    await createCollaborationInvite().execute({ data: {
      userName: inviteForm.value.userName.trim(), daemonId: instance.daemonId, instanceUuid: instance.instanceUuid,
      role, permissions, expiresAt: inviteForm.value.expiresAt?.valueOf() || 0
    } });
    message.success(t("COLLAB_INVITE_SENT"));
    showInvite.value = false;
    inviteForm.value = { userName: "", instanceKey: "", role: "viewer", permissions: [], expiresAt: undefined };
    matchedUser.value = undefined;
    await loadAll();
  } catch (error: any) { reportErrorMsg(error); }
  finally { sendingInvite.value = false; }
}

async function verifyInviteUser() {
  if (checkingUser.value) return false;
  const username = inviteForm.value.userName.trim();
  matchedUser.value = undefined;
  if (!username) return false;
  checkingUser.value = true;
  try {
    const result = await queryUsername().execute({ params: { username }, forceRequest: true });
    if (username !== inviteForm.value.userName.trim()) return false;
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

function sharedInstanceName(item: InstanceMemberItem) {
  const instance = instancesByKey.value.get(`${item.daemonId}:${item.instanceUuid}`);
  return instance?.nickname || item.instanceName || item.instanceUuid;
}

function inviteInstanceName(item: CollaborationInviteItem) {
  return instancesByKey.value.get(`${item.daemonId}:${item.instanceUuid}`)?.nickname || item.instanceUuid;
}

async function handleInvite(item: CollaborationInviteItem, accept: boolean) {
  if (pendingInvites.has(item.id)) return;
  pendingInvites.set(item.id, accept);
  try { await handleCollaborationInvite(item.id)().execute({ data: { accept } }); await loadAll(); }
  catch (error: any) { reportErrorMsg(error); }
  finally { pendingInvites.delete(item.id); }
}

async function changeMember(item: InstanceMemberItem, role: string) {
  if (role === "custom") return openPermissionEditor(item);
  try { await updateInstanceMember(item.id)().execute({ data: { role, permissions: rolePermissions.value[role] || [] } }); await loadAll(); }
  catch (error: any) { reportErrorMsg(error); }
}

/** 自定义权限面板：勾选这个成员在当前实例上被允许执行的动作。 */
function openPermissionEditor(item: InstanceMemberItem) {
  const selected = ref<string[]>(item.permissions.filter((permission) => permission !== "*"));
  Modal.confirm({
    title: `${item.memberName || item.memberUuid} · 自定义权限`,
    width: 520,
    okText: "保存",
    cancelText: "取消",
    content: () =>
      h(
        "div",
        { style: "display:flex;flex-wrap:wrap;gap:8px 16px;max-height:320px;overflow:auto;padding:4px 0" },
        allPermissions.value.map((permission) =>
          h(
            "label",
            { key: permission, style: "display:flex;align-items:center;gap:6px;width:45%;cursor:pointer;font-size:13px" },
            [
              h("input", {
                type: "checkbox",
                checked: selected.value.includes(permission),
                onChange: (event: any) => {
                  const on = Boolean(event.target.checked);
                  selected.value = on
                    ? Array.from(new Set([...selected.value, permission]))
                    : selected.value.filter((value) => value !== permission);
                }
              }),
              h("span", null, permissionLabel(permission))
            ]
          )
        )
      ),
    async onOk() {
      if (!selected.value.length) {
        message.warning("自定义权限至少选择一项");
        return Promise.reject(new Error("至少选择一项权限"));
      }
      try {
        await updateInstanceMember(item.id)().execute({ data: { role: "custom", permissions: [...selected.value] } });
        await loadAll();
      } catch (error: any) {
        reportErrorMsg(error);
        return Promise.reject(error);
      }
    }
  });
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
onBeforeUnmount(() => { ++loadVersion; });
</script>

<template>
  <CardPanel :padding="false">
    <template #body>
      <section v-if="viewMode === 'shared'" class="collab-shared" :aria-label="t('COLLAB_SHARED_WITH_ME')">
        <header class="shared-header">
          <div>
            <h2>{{ t("COLLAB_SHARED_WITH_ME") }}</h2>
            <dl v-if="sharedMembers.length || !loading" class="shared-summary">
              <div>
                <dt>{{ t("COLLAB_INSTANCE") }}</dt>
                <dd>{{ sharedMembers.length }}</dd>
              </div>
              <div>
                <dt>{{ t("TXT_CODE_2e5d3d0f") }}</dt>
                <dd>{{ sharedOwnerCount }}</dd>
              </div>
            </dl>
          </div>
          <a-button class="shared-action" :icon="h(ReloadOutlined)" :loading="loading" @click="loadAll">
            {{ t("COLLAB_REFRESH") }}
          </a-button>
        </header>

        <ul v-if="sharedMembers.length" class="shared-instances" role="list" :aria-busy="loading">
          <li v-for="item in sharedMembers" :key="item.id" class="shared-instance">
            <div class="shared-instance-info">
              <h3>{{ sharedInstanceName(item) }}</h3>
              <div class="shared-instance-access">
                <span>{{ t("COLLAB_SHARED_BY", { name: item.ownerName || item.ownerUuid }) }}</span>
                <span class="shared-instance-role">{{ roleLabel(item.role) }}</span>
              </div>
            </div>
            <a-button class="shared-action shared-console" type="primary" :icon="h(LoginOutlined)" @click="openSharedInstance(item)">
              {{ t("TXT_CODE_aa43b248") }}
            </a-button>
          </li>
        </ul>
        <a-skeleton v-else-if="loading" active :title="false" :paragraph="{ rows: 1 }" class="shared-placeholder" />
        <a-empty v-else class="shared-placeholder" :description="t('TXT_CODE_NO_DATA')" />
      </section>

      <section v-else class="collab-user">
        <header class="page-head">
          <div><span class="eyebrow">{{ t("COLLAB_SHARED_OPERATIONS") }}</span><h2>{{ pageTitle }}</h2><p>{{ pageDescription }}</p></div>
          <a-space><a-button :icon="h(ReloadOutlined)" :loading="loading" @click="loadAll"/><a-button v-if="viewMode === 'members'" type="primary" :icon="h(TeamOutlined)" @click="showInvite = true">{{ t("COLLAB_INVITE_MEMBER") }}</a-button></a-space>
        </header>

        <div v-if="viewMode === 'members'" class="summary-strip compact-summary">
          <div><strong>{{ ownedMembers.length }}</strong><span>{{ t("COLLAB_MANAGED_MEMBERS") }}</span></div>
          <div><strong>{{ ownedInstances.length }}</strong><span>我拥有的实例</span></div>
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
                <div class="member-head"><div class="avatar">{{ item.memberUuid.slice(0, 2).toUpperCase() }}</div><div><strong>{{ item.memberName || item.memberUuid }}</strong><span>{{ item.instanceName || item.instanceUuid }} · {{ roleLabel(item.role) }}</span></div><a-switch :checked="item.active" @change="(value: boolean | string | number) => toggleMember(item, value)" /></div>
                <div class="member-controls"><a-select :value="item.role" :options="roleOptions" @change="(role) => role && changeMember(item, String(role))"/><a-button type="text" @click="openPermissionEditor(item)">权限</a-button><a-button danger type="text" :icon="h(DeleteOutlined)" @click="removeMember(item)">{{ t("COLLAB_REMOVE") }}</a-button></div>
                <time v-if="item.expiresAt">{{ t("COLLAB_EXPIRES_AT", { time: new Date(item.expiresAt).toLocaleString() }) }}</time>
              </article>
              <a-empty v-if="!ownedMembers.length" :description="t('COLLAB_NO_MEMBERS')" />
            </div>
          </a-tab-pane>
        </a-tabs>

        <a-tabs v-else v-model:active-key="activeTab" class="workspace-tabs">
          <a-tab-pane key="invites" :tab="t('COLLAB_INVITATIONS')">
            <div class="invite-columns">
              <div>
                <div class="section-title"><h3>{{ t("COLLAB_RECEIVED") }}</h3></div>
                <article v-for="item in receivedInvites" :key="item.id" class="surface invite-row">
                  <div>
                    <strong>{{ inviteInstanceName(item) }}</strong>
                    <span>{{ t("COLLAB_INVITED_BY", { name: item.ownerName || item.ownerUuid }) }} · {{ roleLabel(item.role) }}</span>
                  </div>
                  <div>
                    <a-tag>{{ t(`COLLAB_INVITE_STATUS_${item.status.toUpperCase()}`) }}</a-tag>
                    <a-space v-if="item.status === 'pending'">
                      <a-button
                        type="primary"
                        :loading="pendingInvites.get(item.id) === true"
                        :disabled="pendingInvites.get(item.id) === false"
                        @click="handleInvite(item, true)"
                      >{{ t("COLLAB_ACCEPT") }}</a-button>
                      <a-button
                        :loading="pendingInvites.get(item.id) === false"
                        :disabled="pendingInvites.get(item.id) === true"
                        @click="handleInvite(item, false)"
                      >{{ t("COLLAB_REJECT") }}</a-button>
                    </a-space>
                    <a-button v-else-if="item.status === 'approved'" type="link" @click="openSharedInstance(item)">
                      {{ t("COLLAB_OPEN_INSTANCE") }}
                    </a-button>
                  </div>
                </article>
                <a-skeleton v-if="loading && !receivedInvites.length" active :title="false" :paragraph="{ rows: 1 }" />
                <a-empty v-else-if="!receivedInvites.length" :description="t('COLLAB_NO_INVITES')" />
              </div>
              <div><div class="section-title"><h3>{{ t("COLLAB_SENT") }}</h3></div><article v-for="item in sentInvites" :key="item.id" class="surface invite-row"><div><strong>{{ item.targetUserName }}</strong><span>{{ inviteInstanceName(item) }} · {{ roleLabel(item.role) }}</span></div><a-tag>{{ t(`COLLAB_INVITE_STATUS_${item.status.toUpperCase()}`) }}</a-tag></article><a-empty v-if="!sentInvites.length" :description="t('COLLAB_NO_SENT_INVITES')" /></div>
            </div>
          </a-tab-pane>

          <a-tab-pane key="notifications"><template #tab><span><BellOutlined /> {{ t("COLLAB_NOTIFICATIONS") }} <a-badge v-if="unreadCount" :count="unreadCount" /></span></template><div class="notice-list"><button v-for="item in notifications" :key="item.id" class="notice-row" :class="{ unread: !item.read }" @click="readNotice(item)"><span class="notice-mark"></span><div><strong>{{ item.title }}</strong><p>{{ item.content }}</p></div><time>{{ new Date(item.createdAt).toLocaleString() }}</time></button><a-empty v-if="!notifications.length" :description="t('COLLAB_NO_NOTIFICATIONS')" /></div></a-tab-pane>
        </a-tabs>
      </section>

      <a-modal
        v-model:open="showInvite"
        :title="t('COLLAB_INVITE_MEMBER')"
        :ok-text="t('COLLAB_SEND_INVITE')"
        :confirm-loading="sendingInvite"
        :mask-closable="!sendingInvite"
        :keyboard="!sendingInvite"
        :closable="!sendingInvite"
        :cancel-button-props="{ disabled: sendingInvite }"
        @ok="sendInvite"
      >
        <a-form layout="vertical"><a-alert class="invite-help" type="info" show-icon :message="t('COLLAB_INVITE_FORM_HINT')"/><a-form-item :label="t('COLLAB_INSTANCE')" required><a-select v-model:value="inviteForm.instanceKey" :placeholder="t('COLLAB_SELECT_INSTANCE')" :options="ownedInstances.map(item => ({ value: `${item.daemonId}:${item.instanceUuid}`, label: item.nickname || item.instanceUuid }))" /></a-form-item><a-form-item :label="t('COLLAB_USERNAME')" required><a-input-search v-model:value="inviteForm.userName" :loading="checkingUser" :placeholder="t('COLLAB_USERNAME_EXACT_HINT')" :enter-button="t('COLLAB_VERIFY_USER')" @input="clearMatchedUser" @search="verifyInviteUser" /></a-form-item><a-alert v-if="matchedUser" class="matched-user" type="success" show-icon :icon="h(CheckCircleOutlined)" :message="t('COLLAB_USER_MATCHED', { name: matchedUser.userName })"/><a-form-item :label="t('COLLAB_ROLE')"><a-select v-model:value="inviteForm.role" :options="roleOptions" /></a-form-item><a-form-item :label="t('COLLAB_ACCESS_EXPIRY')"><a-date-picker v-model:value="inviteForm.expiresAt" show-time class="full" :disabled-date="(date: Dayjs) => date.isBefore(dayjs(), 'day')" /></a-form-item><a-form-item v-if="inviteForm.role === 'custom'" label="自定义权限"><a-checkbox-group v-model:value="inviteForm.permissions" :options="allPermissions.map(permission => ({ value: permission, label: permissionLabel(permission) }))" /></a-form-item><a-alert v-else type="info" show-icon :message="`该角色包含 ${rolePermissions[inviteForm.role]?.length || 0} 项权限`" /></a-form>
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
.member-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 12px; } .member-card { padding: 15px; } .member-head { display: grid; grid-template-columns: 42px minmax(0,1fr) auto; gap: 10px; align-items: center; } .avatar { display: grid; place-items: center; width: 42px; height: 42px; border-radius: 50%; background: var(--accent-soft); color: var(--accent-primary); font-weight: 700; } .member-head strong, .member-head span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .member-head span, .member-card time, .invite-row span { color: var(--text-muted); font-size: 12px; } .member-controls { display: flex; justify-content: space-between; gap: 10px; margin-top: 14px; } .member-controls .ant-select { min-width: 130px; } .member-card time { display: block; margin-top: 9px; }
.notice-list { display: flex; flex-direction: column; gap: 9px; } .invite-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 14px; } .invite-row strong, .invite-row span { display: block; }
.invite-columns { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 20px; } .invite-columns > div { min-width: 0; } .invite-row { margin-bottom: 9px; }
.notice-row { display: grid; grid-template-columns: 8px minmax(0,1fr) auto; gap: 12px; width: 100%; padding: 14px; color: inherit; text-align: left; border: 1px solid var(--border-subtle); background: var(--surface-card); cursor: pointer; } .notice-row.unread { border-color: var(--accent-primary); } .notice-mark { width: 7px; height: 7px; margin-top: 6px; border-radius: 50%; background: transparent; } .notice-row.unread .notice-mark { background: var(--accent-primary); } .notice-row p { margin: 4px 0 0; color: var(--text-muted); } .notice-row time { color: var(--text-muted); font-size: 12px; } .full { width: 100%; }
.invite-help, .matched-user { margin-bottom: 16px; }
@media (max-width: 800px) { .collab-user { padding: 16px; } .page-head { align-items: stretch; flex-direction: column; } .summary-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); } .summary-strip.inbox-summary { grid-template-columns: 1fr; } .summary-strip div:nth-child(2) { border-right: 0; } .summary-strip.inbox-summary div { border-right: 0; border-bottom: 1px solid var(--border-subtle); } .summary-strip.inbox-summary div:last-child { border-bottom: 0; } .invite-columns { grid-template-columns: 1fr; } .notice-row { grid-template-columns: 8px minmax(0,1fr); } .notice-row time { grid-column: 2; } }

.collab-shared {
  container-type: inline-size;
  padding: clamp(12px, 2.3vw, 24px);
  color: var(--text-primary);
  text-align: start;
  word-break: normal;
  overflow-wrap: anywhere;
}

.shared-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px 16px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-default);

  h2 {
    margin: 0;
    color: inherit;
    font-size: 22px;
    font-weight: 650;
    line-height: 1.35;
  }
}

.shared-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin: 6px 0 0;
  color: var(--text-muted);

  > div {
    display: flex;
    align-items: baseline;
    gap: 6px;
  }

  dd {
    margin: 0;
    color: var(--text-primary);
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }
}

.shared-instances {
  margin: 0;
  padding: 0;
  list-style: none;
}

.shared-instance {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, max-content);
  align-items: center;
  gap: 10px 16px;
  padding: 12px 0;

  & + & {
    border-top: 1px solid var(--border-default);
  }

  &:last-child {
    padding-bottom: 0;
  }

  h3 {
    margin: 0 0 4px;
    color: inherit;
    font-size: 16px;
    font-weight: 650;
  }
}

.shared-instance-info {
  min-width: 0;
}

.shared-instance-access {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  color: var(--text-muted);
}

.shared-instance-role {
  padding: 1px 8px;
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--text-primary);
}

.shared-placeholder {
  margin: 0;
  padding: 20px 0 8px;
}

.shared-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  height: auto;
  max-width: 100%;
  white-space: normal;

  &:focus-visible {
    outline-offset: 2px;
  }
}

@container (max-width: 28rem) {
  .shared-instance {
    grid-template-columns: minmax(0, 1fr);
  }

  .shared-console {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .shared-action {
    transition: none;

    &:not(:disabled):active {
      transform: none;
    }
  }
}
</style>

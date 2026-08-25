<script setup lang="ts">
import { t } from "@/lang/i18n";
import {
  claimSupportTicket,
  closeSupportTicket,
  reopenSupportTicket,
  replySupportTicket,
  updateSupportTicket,
  type TicketItem
} from "@/services/apis/collaboration";
import { useAppStateStore } from "@/stores/useAppStateStore";
import { reportErrorMsg } from "@/tools/validator";
import { CheckCircleOutlined, ClockCircleOutlined, SendOutlined, ToolOutlined } from "@ant-design/icons-vue";
import { message } from "ant-design-vue";
import { computed, h, ref } from "vue";

const props = defineProps<{ ticket: TicketItem; staff?: boolean }>();
const emit = defineEmits<{ refreshed: [] }>();
const { state } = useAppStateStore();
const expanded = ref(false);
const reply = ref("");
const busy = ref(false);

const isAssignedToMe = computed(() => props.ticket.assigneeUuid === state.userInfo?.uuid);
const isApprovedTicket = computed(() => props.ticket.reviewStatus === "approved");
const canClaim = computed(() => props.staff && isApprovedTicket.value && !props.ticket.assigneeUuid && props.ticket.status !== "closed");
const canReply = computed(() => isApprovedTicket.value && props.ticket.status !== "closed" && (!props.staff || isAssignedToMe.value));
const canGrantAccess = computed(() => props.staff && isApprovedTicket.value && isAssignedToMe.value && props.ticket.instanceUuid && props.ticket.status !== "closed");
const canClose = computed(() => isApprovedTicket.value && props.ticket.status !== "closed" && (!props.staff || isAssignedToMe.value));
const canReopen = computed(() => !props.staff && isApprovedTicket.value && props.ticket.status === "closed");
const statusMeta = computed(() => {
  const values: Record<string, { label: string; color: string }> = {
    open: { label: t("COLLAB_TICKET_STATUS_OPEN"), color: "blue" },
    processing: { label: t("COLLAB_TICKET_STATUS_PROCESSING"), color: "green" },
    waiting_user: { label: t("COLLAB_TICKET_STATUS_WAITING_USER"), color: "orange" },
    closed: { label: t("COLLAB_TICKET_STATUS_CLOSED"), color: "default" }
  };
  return values[props.ticket.status] || values.open;
});

const reviewMeta = computed(() => {
  const values: Record<string, { label: string; color: string }> = {
    pending: { label: "审核中", color: "blue" },
    approved: { label: "已通过", color: "green" },
    rejected: { label: "已驳回", color: "red" },
    spam: { label: "已拦截", color: "red" }
  };
  return values[props.ticket.reviewStatus] || null;
});

async function run(action: () => Promise<unknown>, success: string) {
  busy.value = true;
  try {
    await action();
    message.success(success);
    emit("refreshed");
  } catch (error: any) {
    reportErrorMsg(error);
  } finally {
    busy.value = false;
  }
}

function claim() {
  return run(() => claimSupportTicket(props.ticket.id)().execute(), t("COLLAB_TICKET_CLAIMED"));
}

function grantAccess() {
  return run(
    () => updateSupportTicket(props.ticket.id)().execute({ data: { temporaryAccessUntil: Date.now() + 2 * 3600 * 1000 } }),
    t("COLLAB_TICKET_ACCESS_GRANTED")
  );
}

async function sendReply() {
  const content = reply.value.trim();
  if (!content) return message.warning(t("COLLAB_ENTER_TICKET_REPLY"));
  await run(() => replySupportTicket(props.ticket.id)().execute({ data: { content } }), t("COLLAB_TICKET_REPLY_SENT"));
  reply.value = "";
}

function close() {
  return run(() => closeSupportTicket(props.ticket.id)().execute(), t("COLLAB_TICKET_CLOSED"));
}

function reopen() {
  return run(() => reopenSupportTicket(props.ticket.id)().execute(), t("COLLAB_TICKET_REOPENED"));
}
</script>

<template>
  <article class="ticket-card">
    <button class="ticket-summary" type="button" @click="expanded = !expanded">
      <span class="ticket-main">
        <span class="ticket-title-row">
          <strong>{{ ticket.subject }}</strong>
          <a-tag :color="statusMeta.color">{{ statusMeta.label }}</a-tag>
          <a-tag v-if="reviewMeta" :color="reviewMeta.color">{{ reviewMeta.label }}</a-tag>
        </span>
        <span class="ticket-meta">
          {{ ticket.instanceUuid || t("COLLAB_GENERAL_TICKET") }}
          · {{ t("COLLAB_TICKET_UPDATED_AT", { time: new Date(ticket.updatedAt || ticket.createdAt).toLocaleString() }) }}
        </span>
      </span>
      <span class="ticket-owner">
        {{ ticket.assigneeName ? t("COLLAB_TICKET_ASSIGNEE", { name: ticket.assigneeName }) : t("COLLAB_TICKET_UNASSIGNED") }}
      </span>
    </button>

    <div v-if="expanded" class="ticket-detail">
      <a-alert v-if="ticket.validityNote" type="warning" show-icon :message="`AI 初筛：${Math.round((ticket.validityScore || 0) * 100)}% · ${ticket.validityNote}`" style="margin-top:14px" />

      <div class="conversation">
        <div class="message user-message">
          <div class="message-head"><strong>{{ ticket.creatorName || t("COLLAB_TICKET_USER") }}</strong><time>{{ new Date(ticket.createdAt).toLocaleString() }}</time></div>
          <p>{{ ticket.content }}</p>
        </div>
        <div v-for="item in ticket.messages || []" :key="item.id" class="message" :class="item.authorType === 'staff' ? 'staff-message' : 'user-message'">
          <div class="message-head"><strong>{{ item.authorName || t(item.authorType === 'staff' ? 'COLLAB_TICKET_SUPPORT' : 'COLLAB_TICKET_USER') }}</strong><time>{{ new Date(item.createdAt).toLocaleString() }}</time></div>
          <p>{{ item.content }}</p>
        </div>
      </div>

      <a-alert
        v-if="ticket.temporaryAccessUntil && ticket.status !== 'closed'"
        type="info"
        show-icon
        :message="t('COLLAB_TICKET_ACCESS_UNTIL', { time: new Date(ticket.temporaryAccessUntil).toLocaleString() })"
      />
      <a-alert
        v-if="!isApprovedTicket"
        type="info"
        show-icon
        :message="ticket.reviewStatus === 'rejected' ? t('COLLAB_TICKET_REJECTED_LOCKED') : ticket.reviewStatus === 'spam' ? t('COLLAB_TICKET_SPAM_LOCKED') : t('COLLAB_TICKET_PENDING_LOCKED')"
      />

      <div v-if="canReply" class="reply-box">
        <a-textarea v-model:value="reply" :rows="3" :maxlength="5000" :placeholder="t('COLLAB_TICKET_REPLY_PLACEHOLDER')" />
        <a-button type="primary" :icon="h(SendOutlined)" :loading="busy" @click="sendReply">{{ t("COLLAB_SEND_REPLY") }}</a-button>
      </div>

      <footer class="ticket-actions">
        <a-space wrap>
          <a-button v-if="canClaim" type="primary" :icon="h(ToolOutlined)" :loading="busy" @click="claim">{{ t("COLLAB_CLAIM_TICKET") }}</a-button>
          <a-button v-if="canGrantAccess" :icon="h(ClockCircleOutlined)" :loading="busy" @click="grantAccess">{{ t("COLLAB_GRANT_TWO_HOURS") }}</a-button>
          <a-button v-if="canClose" :icon="h(CheckCircleOutlined)" :loading="busy" @click="close">{{ t("COLLAB_CLOSE_TICKET") }}</a-button>
          <a-button v-if="canReopen" :loading="busy" @click="reopen">{{ t("COLLAB_REOPEN_TICKET") }}</a-button>
        </a-space>
        <span v-if="staff && ticket.assigneeUuid && !isAssignedToMe" class="assigned-note">{{ t("COLLAB_TICKET_HANDLED_BY_OTHER") }}</span>
      </footer>
    </div>
  </article>
</template>

<style scoped lang="scss">
.ticket-card { overflow: hidden; border: 1px solid var(--border-subtle); background: var(--surface-card); backdrop-filter: saturate(145%) blur(16px); }
.ticket-summary { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 18px; width: 100%; padding: 16px; color: inherit; text-align: left; border: 0; background: transparent; cursor: pointer; }
.ticket-main, .ticket-title-row { min-width: 0; } .ticket-title-row { display: flex; align-items: center; gap: 9px; } .ticket-title-row strong { overflow: hidden; color: var(--text-primary); text-overflow: ellipsis; white-space: nowrap; }
.ticket-meta, .ticket-owner, .assigned-note { color: var(--text-muted); font-size: 12px; } .ticket-meta { display: block; margin-top: 6px; } .ticket-owner { align-self: center; }
.ticket-detail { padding: 0 16px 16px; border-top: 1px solid var(--border-subtle); } .conversation { display: flex; flex-direction: column; gap: 10px; padding: 16px 0; }
.message { max-width: 86%; padding: 11px 13px; border-left: 3px solid var(--border-subtle); background: color-mix(in srgb, var(--surface-card) 72%, transparent); } .staff-message { align-self: flex-end; border-left: 0; border-right: 3px solid var(--accent-primary); }
.message-head { display: flex; justify-content: space-between; gap: 18px; } .message-head time { color: var(--text-muted); font-size: 11px; } .message p { margin: 6px 0 0; color: var(--text-secondary); white-space: pre-wrap; }
.reply-box { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 10px; margin-top: 14px; } .ticket-actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; }
@media (max-width: 700px) { .ticket-summary { grid-template-columns: 1fr; gap: 6px; } .ticket-owner { justify-self: start; } .message { max-width: 100%; } .reply-box { grid-template-columns: 1fr; } .ticket-actions { align-items: flex-start; flex-direction: column; } }
</style>

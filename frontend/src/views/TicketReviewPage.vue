<script setup lang="ts">
import { listReviewTickets, reviewSupportTicket, type TicketItem } from "@/services/apis/collaboration";
import { reportErrorMsg } from "@/tools/validator";
import { CheckOutlined, CloseOutlined, ReloadOutlined, SafetyCertificateOutlined } from "@ant-design/icons-vue";
import { message, Modal } from "ant-design-vue";
import { computed, h, onMounted, ref } from "vue";

const loading = ref(false);
const tickets = ref<TicketItem[]>([]);
const activeTab = ref("pending");
const busyId = ref("");

const pending = computed(() => tickets.value.filter((item) => item.reviewStatus === "pending"));
const spam = computed(() => tickets.value.filter((item) => item.reviewStatus === "spam"));
const visible = computed(() => (activeTab.value === "pending" ? pending.value : spam.value));

function scoreColor(score: number) {
  if (score >= 0.75) return "#22c55e";
  if (score >= 0.5) return "#f59e0b";
  return "#ef4444";
}

async function load() {
  loading.value = true;
  try {
    const result = await listReviewTickets().execute({ forceRequest: true });
    tickets.value = result.value || [];
  } catch (error: any) {
    reportErrorMsg(error);
  } finally {
    loading.value = false;
  }
}

async function review(item: TicketItem, approved: boolean) {
  busyId.value = item.id;
  try {
    await reviewSupportTicket(item.id)().execute({ data: { approved } });
    message.success(approved ? "已通过" : "已驳回");
    await load();
  } catch (error: any) {
    reportErrorMsg(error);
  } finally {
    busyId.value = "";
  }
}

function reject(item: TicketItem) {
  Modal.confirm({
    title: "驳回工单",
    content: "确定驳回这条工单吗？驳回后提交者会收到通知。",
    async onOk() {
      await review(item, false);
    }
  });
}

onMounted(load);
</script>

<template>
  <section class="review-page">
    <header class="page-head">
      <div>
        <span class="eyebrow">工单审核</span>
        <h1>审核队列</h1>
        <p>系统会先做有效性初筛，这里只保留待人工确认的工单。</p>
      </div>
      <a-button :icon="h(ReloadOutlined)" :loading="loading" @click="load">刷新</a-button>
    </header>

    <div class="stat-strip">
      <div><strong>{{ pending.length }}</strong><span>待审核</span></div>
      <div><strong>{{ spam.length }}</strong><span>已自动拦截</span></div>
    </div>

    <a-tabs v-model:active-key="activeTab" class="review-tabs">
      <a-tab-pane key="pending" :tab="`待审核 (${pending.length})`" />
      <a-tab-pane key="spam" :tab="`已拦截 (${spam.length})`" />
    </a-tabs>

    <div v-if="visible.length" class="review-list">
      <article v-for="item in visible" :key="item.id" class="review-card">
        <div class="review-head">
          <div>
            <div class="title-row">
              <strong>{{ item.subject }}</strong>
              <a-tag :color="item.reviewStatus === 'spam' ? 'red' : 'blue'">{{ item.reviewStatus === 'spam' ? '已拦截' : '待审核' }}</a-tag>
            </div>
            <span class="meta">{{ item.creatorName || item.creatorUuid }} · {{ item.instanceUuid || '未关联实例' }} · {{ new Date(item.createdAt).toLocaleString() }}</span>
          </div>
          <a-space>
            <a-button type="primary" :icon="h(CheckOutlined)" :loading="busyId === item.id" @click="review(item, true)">通过</a-button>
            <a-button danger :icon="h(CloseOutlined)" :loading="busyId === item.id" @click="reject(item)">驳回</a-button>
          </a-space>
        </div>
        <p class="content">{{ item.content }}</p>
        <div class="ai-note">
          <SafetyCertificateOutlined />
          <span>AI 初筛：<strong :style="{ color: scoreColor(item.validityScore) }">{{ Math.round((item.validityScore || 0) * 100) }}%</strong></span>
          <span v-if="item.validityNote" class="reason">{{ item.validityNote }}</span>
        </div>
      </article>
    </div>
    <a-empty v-else description="当前没有需要审核的工单" />
  </section>
</template>

<style scoped lang="scss">
.review-page { max-width: 1080px; margin: 0 auto; padding: 8px 4px 32px; }
.page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; margin-bottom: 18px; }
.page-head h1 { margin: 4px 0 8px; font-size: 28px; letter-spacing: 0; }
.page-head p { margin: 0; color: var(--text-muted); }
.eyebrow { color: var(--accent-primary); font-size: 12px; font-weight: 700; text-transform: uppercase; }
.stat-strip { display: grid; grid-template-columns: repeat(2, 1fr); margin-bottom: 12px; border: 1px solid var(--border-subtle); background: var(--surface-card); backdrop-filter: saturate(145%) blur(16px); }
.stat-strip > div { padding: 16px 20px; border-right: 1px solid var(--border-subtle); }
.stat-strip > div:last-child { border-right: 0; }
.stat-strip strong, .stat-strip span { display: block; }
.stat-strip strong { font-size: 22px; color: var(--text-primary); }
.stat-strip span { color: var(--text-muted); font-size: 12px; }
.review-tabs { margin-bottom: 10px; }
.review-list { display: flex; flex-direction: column; gap: 12px; }
.review-card { border: 1px solid var(--border-subtle); background: var(--surface-card); backdrop-filter: saturate(145%) blur(16px); padding: 18px; }
.review-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.title-row strong { font-size: 16px; color: var(--text-primary); }
.meta { display: block; margin-top: 5px; color: var(--text-muted); font-size: 12px; }
.content { margin: 14px 0; color: var(--text-secondary); white-space: pre-wrap; }
.ai-note { display: flex; align-items: center; gap: 8px; padding-top: 12px; border-top: 1px solid var(--border-subtle); color: var(--text-muted); font-size: 13px; flex-wrap: wrap; }
.ai-note .reason { color: var(--text-secondary); }
@media (max-width: 700px) {
  .page-head { flex-direction: column; }
  .stat-strip { grid-template-columns: 1fr; }
  .stat-strip > div { border-right: 0; border-bottom: 1px solid var(--border-subtle); }
  .stat-strip > div:last-child { border-bottom: 0; }
  .review-head { flex-direction: column; }
}
</style>
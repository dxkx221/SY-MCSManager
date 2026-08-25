<script setup lang="ts">
import SupportTicketCard from "@/components/SupportTicketCard.vue";
import { userInfoApi } from "@/services/apis";
import { createSupportTicket, listMyTickets, type TicketItem } from "@/services/apis/collaboration";
import { reportErrorMsg } from "@/tools/validator";
import type { UserInstance } from "@/types/user";
import { InboxOutlined, ReloadOutlined, SendOutlined } from "@ant-design/icons-vue";
import { message } from "ant-design-vue";
import { computed, h, onMounted, ref } from "vue";

const loading = ref(false);
const submitting = ref(false);
const instances = ref<UserInstance[]>([]);
const tickets = ref<TicketItem[]>([]);
const form = ref({ instanceKey: "", subject: "", content: "" });

const ownedInstances = computed(() => instances.value.filter((item) => !item.collaborationOwnerUuid));
const pendingCount = computed(() => tickets.value.filter((item) => item.reviewStatus === "approved" && item.status !== "closed").length);

async function loadInstances() {
  try {
    const me = await userInfoApi().execute({ params: { advanced: true }, forceRequest: true });
    instances.value = me.value?.instances || [];
  } catch (error: any) {
    reportErrorMsg(error);
  }
}

async function loadMine() {
  loading.value = true;
  try {
    const result = await listMyTickets().execute({ forceRequest: true });
    tickets.value = result.value || [];
  } catch (error: any) {
    reportErrorMsg(error);
  } finally {
    loading.value = false;
  }
}

async function submitTicket() {
  if (!form.value.subject.trim()) return message.warning("请填写工单主题");
  if (!form.value.content.trim()) return message.warning("请填写问题描述");
  const [daemonId, instanceUuid] = (form.value.instanceKey || ":").split(":");
  submitting.value = true;
  try {
    const result = await createSupportTicket().execute({
      data: {
        daemonId,
        instanceUuid,
        subject: form.value.subject.trim(),
        content: form.value.content.trim()
      }
    });
    const ticket = result.value;
    if (ticket?.reviewStatus === "spam") {
      message.warning("内容已被自动拦截，可能未通过有效性检测。");
    } else {
      message.success("工单已提交，等待审核。");
    }
    form.value = { instanceKey: "", subject: "", content: "" };
    await loadMine();
  } catch (error: any) {
    reportErrorMsg(error);
  } finally {
    submitting.value = false;
  }
}

onMounted(async () => {
  await Promise.all([loadInstances(), loadMine()]);
});
</script>

<template>
  <section class="ticket-page">
    <header class="page-head">
      <div>
        <span class="eyebrow">支持中心</span>
        <h1>工单中心</h1>
        <p>提交问题后由系统自动初筛，审核通过后会有客服跟进。</p>
      </div>
      <a-button :icon="h(ReloadOutlined)" :loading="loading" @click="loadMine">刷新</a-button>
    </header>

    <div class="stat-strip">
      <div><strong>{{ tickets.length }}</strong><span>我的工单</span></div>
      <div><strong>{{ pendingCount }}</strong><span>处理中</span></div>
      <div><strong>{{ ownedInstances.length }}</strong><span>可关联实例</span></div>
    </div>

    <article class="panel submit-panel">
      <div class="panel-title">
        <InboxOutlined />
        <div><h2>提交工单</h2><p>请尽量描述清楚问题，垃圾或无效内容会被自动拦截。</p></div>
      </div>
      <a-form layout="vertical" class="submit-form">
        <a-form-item label="关联实例（可选）">
          <a-select v-model:value="form.instanceKey" allow-clear placeholder="选择你需要协助的实例">
            <a-select-option v-for="item in ownedInstances" :key="`${item.daemonId}:${item.instanceUuid}`" :value="`${item.daemonId}:${item.instanceUuid}`">
              {{ item.nickname || item.instanceUuid }}
            </a-select-option>
          </a-select>
        </a-form-item>
        <a-form-item label="主题" required>
          <a-input v-model:value="form.subject" :maxlength="120" placeholder="简要说明问题" />
        </a-form-item>
        <a-form-item label="问题描述" required>
          <a-textarea v-model:value="form.content" :rows="6" :maxlength="5000" show-count placeholder="请描述遇到的情况、期望的帮助等" />
        </a-form-item>
        <a-button type="primary" :icon="h(SendOutlined)" :loading="submitting" @click="submitTicket">提交工单</a-button>
      </a-form>
    </article>

    <div class="panel list-panel">
      <div class="panel-title">
        <div><h2>我的工单</h2><p>只有提交者本人和审核人员可以看到这些内容。</p></div>
      </div>
      <div v-if="tickets.length" class="ticket-list">
        <SupportTicketCard v-for="item in tickets" :key="item.id" :ticket="item" @refreshed="loadMine" />
      </div>
      <a-empty v-else description="暂无工单" />
    </div>
  </section>
</template>

<style scoped lang="scss">
.ticket-page { max-width: 1080px; margin: 0 auto; padding: 8px 4px 32px; }
.page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 18px; margin-bottom: 18px; }
.page-head h1 { margin: 4px 0 8px; font-size: 28px; letter-spacing: 0; }
.page-head p { margin: 0; color: var(--text-muted); }
.eyebrow { color: var(--accent-primary); font-size: 12px; font-weight: 700; text-transform: uppercase; }
.stat-strip { display: grid; grid-template-columns: repeat(3, 1fr); margin-bottom: 18px; border: 1px solid var(--border-subtle); background: var(--surface-card); backdrop-filter: saturate(145%) blur(16px); }
.stat-strip > div { padding: 16px 20px; border-right: 1px solid var(--border-subtle); }
.stat-strip > div:last-child { border-right: 0; }
.stat-strip strong, .stat-strip span { display: block; }
.stat-strip strong { font-size: 22px; color: var(--text-primary); }
.stat-strip span { color: var(--text-muted); font-size: 12px; }
.panel { border: 1px solid var(--border-subtle); background: var(--surface-card); backdrop-filter: saturate(145%) blur(16px); }
.submit-panel { margin-bottom: 18px; padding: 22px; }
.panel-title { display: flex; align-items: center; gap: 10px; margin-bottom: 16px; color: var(--text-primary); }
.panel-title h2 { margin: 0; font-size: 18px; }
.panel-title p { margin: 3px 0 0; color: var(--text-muted); font-size: 13px; }
.submit-form { margin-top: 8px; }
.list-panel { padding: 22px; }
.ticket-list { display: flex; flex-direction: column; gap: 10px; margin-top: 16px; }
@media (max-width: 700px) {
  .page-head { flex-direction: column; }
  .stat-strip { grid-template-columns: 1fr; }
  .stat-strip > div { border-right: 0; border-bottom: 1px solid var(--border-subtle); }
  .stat-strip > div:last-child { border-bottom: 0; }
  .submit-panel, .list-panel { padding: 16px; }
}
</style>

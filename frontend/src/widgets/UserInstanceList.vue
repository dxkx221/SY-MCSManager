<script setup lang="ts">
import { t } from "@/lang/i18n";
import { computed, h, onMounted, ref } from "vue";
import type { LayoutCard } from "@/types";
import { userInfoApi } from "@/services/apis/index";
import { requestBuyInstanceLocal } from "@/services/apis/redeem";
import { message } from "ant-design-vue";
import { reportErrorMsg } from "@/tools/validator";
import { useRouter } from "vue-router";
import { INSTANCE_STATUS, INSTANCE_STATUS_CODE } from "@/types/const";
import { parseTimestamp } from "../tools/time";
import { useAppStateStore } from "@/stores/useAppStateStore";
import { AppstoreOutlined, TeamOutlined } from "@ant-design/icons-vue";

defineProps<{
  card: LayoutCard;
}>();

const router = useRouter();
const appState = useAppStateStore();

const { execute, state, isLoading } = userInfoApi();
const redeemCode = ref("");
const redeemLoading = ref(false);
const hasInstances = computed(() => Boolean(state.value?.instances?.length));
const showAdminEmpty = computed(() => appState.isAdmin.value && !hasInstances.value);
const roleLabels: Record<string, string> = {
  manager: "COLLAB_ROLE_MANAGER",
  operator: "COLLAB_ROLE_OPERATOR",
  developer: "COLLAB_ROLE_DEVELOPER",
  viewer: "COLLAB_ROLE_VIEWER",
  support: "COLLAB_ROLE_SUPPORT"
};

const columns = [
  {
    title: t("TXT_CODE_f70badb9"),
    dataIndex: "nickname",
    key: "nickname"
  },
  {
    title: t("COLLAB_ACCESS_SOURCE"),
    key: "accessSource"
  },
  {
    title: t("TXT_CODE_5476e012"),
    dataIndex: "status",
    key: "status",
    customRender: (e: { text: INSTANCE_STATUS_CODE }) => {
      return INSTANCE_STATUS[e.text] || e.text;
    }
  },
  {
    title: t("TXT_CODE_5ab2062d"),
    dataIndex: "lastDatetime",
    key: "lastDatetime",
    customRender: (e: { text: number }) => {
      return parseTimestamp(e.text);
    }
  },
  {
    title: t("TXT_CODE_fa920c0"),
    dataIndex: "endTime",
    key: "endTime",
    customRender: (e: { text: number }) => {
      return parseTimestamp(e.text) || t("TXT_CODE_abc080d");
    }
  },
  {
    title: t("TXT_CODE_fe731dfc"),
    key: "operate"
  }
];

const getInstanceList = async () => {
  await execute({
    params: {
      advanced: true
    }
  });
};

const handleRedeem = async () => {
  const code = redeemCode.value.trim().toUpperCase();
  if (!code) {
    message.warning("请输入兑换码");
    return;
  }
  redeemLoading.value = true;
  try {
    await requestBuyInstanceLocal().execute({ data: { code } });
    message.success("兑换成功，实例已开通");
    redeemCode.value = "";
    await getInstanceList();
  } catch (err: any) {
    reportErrorMsg(err);
  } finally {
    redeemLoading.value = false;
  }
};

const operate = (daemonId: string, instanceId: string) => {
  router.push({
    path: "/instances/terminal",
    query: {
      daemonId,
      instanceId
    }
  });
};

const goToInstances = () => router.push({ path: "/instances" });
const goToUsers = () => router.push({ path: "/users" });

onMounted(() => {
  getInstanceList();
});
</script>

<template>
  <CardPanel>
    <template #title>{{ card.title }}</template>
    <template #body>
      <div class="user-instance-workspace">
      <div class="redeem-bar">
        <a-input-search
          v-model:value="redeemCode"
          placeholder="请输入兑换码"
          enter-button="兑换"
          :loading="redeemLoading"
          @search="handleRedeem"
        />
      </div>
      <a-skeleton v-if="isLoading" active :paragraph="{ rows: 5 }" />
      <a-table
        v-else-if="hasInstances"
        :data-source="state?.instances"
        :columns="columns"
        :pagination="false"
        :scroll="{ x: 'max-content' }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'nickname'">
            <div class="instance-name-cell">
              <strong>{{ record.nickname || record.instanceUuid }}</strong>
              <a-tag v-if="record.collaborationOwnerUuid" color="blue">{{ t("COLLAB_SHARED_BADGE") }}</a-tag>
            </div>
          </template>
          <template v-else-if="column.key === 'accessSource'">
            <div v-if="record.collaborationOwnerUuid" class="shared-access">
              <strong>{{ t(roleLabels[record.collaborationRole] || record.collaborationRole) }}</strong>
              <span>{{ t("COLLAB_SHARED_BY", { name: record.collaborationOwnerName || record.collaborationOwnerUuid }) }}</span>
              <span v-if="record.collaborationExpiresAt">{{ t("COLLAB_SHARED_UNTIL", { time: new Date(record.collaborationExpiresAt).toLocaleString() }) }}</span>
            </div>
            <a-tag v-else>{{ t("COLLAB_OWNED_INSTANCE") }}</a-tag>
          </template>
          <template v-else-if="column.key === 'operate'">
            <a-button
              :disabled="record.status === INSTANCE_STATUS_CODE.BUSY"
              @click="operate(record.daemonId, record.instanceUuid)"
            >
              {{ t("TXT_CODE_aa43b248") }}
            </a-button>
          </template>
        </template>
      </a-table>
      <div v-else-if="showAdminEmpty" class="admin-empty-state">
        <a-empty :description="t('USER_APP_ADMIN_EMPTY')">
          <a-space wrap>
            <a-button type="primary" :icon="h(AppstoreOutlined)" @click="goToInstances">{{ t("USER_APP_GO_INSTANCES") }}</a-button>
            <a-button :icon="h(TeamOutlined)" @click="goToUsers">{{ t("USER_APP_GO_USERS") }}</a-button>
          </a-space>
        </a-empty>
      </div>
      <a-empty v-else :description="t('USER_APP_EMPTY')" />
      </div>
    </template>
  </CardPanel>
</template>

<style scoped lang="scss">
.redeem-bar {
  margin-bottom: 12px;
  max-width: 420px;
}
.instance-name-cell { display: flex; align-items: center; gap: 8px; min-width: 180px; }
.instance-name-cell strong { color: var(--text-primary); }
.shared-access { display: flex; flex-direction: column; min-width: 170px; }
.shared-access strong { color: var(--text-primary); }
.shared-access span { color: var(--text-muted); font-size: 12px; }
.admin-empty-state {
  display: grid;
  min-height: 220px;
  place-items: center;
  border: 1px solid var(--border-subtle);
  background: color-mix(in srgb, var(--surface-card) 72%, transparent);
  backdrop-filter: saturate(145%) blur(16px);
}
</style>

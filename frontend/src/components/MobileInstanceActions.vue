<script setup lang="ts">
import { requiresMinecraftEula, verifyEULA } from "@/hooks/useInstance";
import { useScreen } from "@/hooks/useScreen";
import { t } from "@/lang/i18n";
import { userInfoApi } from "@/services/apis";
import { openInstance, restartInstance, stopInstance } from "@/services/apis/instance";
import { useAppStateStore } from "@/stores/useAppStateStore";
import { INSTANCE_STATUS, INSTANCE_STATUS_CODE } from "@/types/const";
import type { UserInstance } from "@/types/user";
import { CodeOutlined, MoreOutlined, PauseCircleOutlined, PlayCircleOutlined, RedoOutlined } from "@ant-design/icons-vue";
import { message, Modal } from "ant-design-vue";
import { useWindowSize } from "@vueuse/core";
import { computed, h, ref, watch } from "vue";
import { useRouter } from "vue-router";

type ActionName = "start" | "stop" | "restart";
const { isPhone } = useScreen();
const { height } = useWindowSize();
const { isLogged } = useAppStateStore();
const router = useRouter();
const open = ref(false);
const instances = ref<UserInstance[]>([]);
const loading = ref(false);
const actingKey = ref("");
const visible = computed(() => isPhone.value && isLogged.value);
const apiMap = { start: openInstance, stop: stopInstance, restart: restartInstance };
const labelMap = { start: "COLLAB_ACTION_START", stop: "COLLAB_ACTION_STOP", restart: "COLLAB_ACTION_RESTART" };
const drawerHeight = computed(() => `${Math.min(Math.max(Math.round(height.value * 0.72), 360), 620)}px`);
const hasPermission = (instance: UserInstance, permission: string) => !instance.collaborationOwnerUuid || Boolean(instance.collaborationPermissions?.includes("*") || instance.collaborationPermissions?.includes(permission));
const canStart = (instance: UserInstance) => instance.status === INSTANCE_STATUS_CODE.STOPPED && hasPermission(instance, "instance.start");
const canStop = (instance: UserInstance) => instance.status === INSTANCE_STATUS_CODE.RUNNING && hasPermission(instance, "instance.stop");
const canRestart = (instance: UserInstance) => instance.status === INSTANCE_STATUS_CODE.RUNNING && hasPermission(instance, "instance.restart");
const statusText = (status: number) => INSTANCE_STATUS[status as INSTANCE_STATUS_CODE] || t("TXT_CODE_c8333afa");

const refresh = async () => {
  if (!visible.value) return;
  loading.value = true;
  try {
    const res = await userInfoApi().execute({ params: { advanced: true } });
    instances.value = res.value?.instances || [];
  } finally {
    loading.value = false;
  }
};
watch(open, (value) => value && refresh());

const executeAction = (action: ActionName, instance: UserInstance) => {
  Modal.confirm({
    title: t("COLLAB_CONFIRM_INSTANCE_ACTION", { action: t(labelMap[action]) }),
    content: instance.nickname || instance.instanceUuid,
    okText: t("COLLAB_CONFIRM"),
    cancelText: t("COLLAB_CANCEL"),
    okType: action === "stop" ? "danger" : "primary",
    async onOk() {
      if (
        action === "start" &&
        requiresMinecraftEula(instance.type) &&
        !(await verifyEULA(instance.instanceUuid, instance.daemonId))
      ) return;
      const key = `${action}:${instance.daemonId}:${instance.instanceUuid}`;
      actingKey.value = key;
      try {
        await apiMap[action]().execute({ params: { uuid: instance.instanceUuid, daemonId: instance.daemonId } });
        message.success(t("COLLAB_INSTANCE_ACTION_SENT", { action: t(labelMap[action]) }));
        await refresh();
      } catch (error: any) {
        message.error(error?.message || t("COLLAB_INSTANCE_ACTION_FAILED"));
        throw error;
      } finally {
        actingKey.value = "";
      }
    }
  });
};

const toTerminal = (instance: UserInstance) => {
  open.value = false;
  router.push({ path: "/instances/terminal", query: { daemonId: instance.daemonId, instanceId: instance.instanceUuid } });
};
</script>

<template>
  <a-button v-if="visible" class="mobile-actions-fab" type="primary" shape="circle" :aria-label="t('COLLAB_MY_INSTANCES')" :icon="h(MoreOutlined)" @click="open = true" />
  <a-drawer v-model:open="open" class="mobile-instance-actions-drawer" :title="t('COLLAB_MY_INSTANCES')" placement="bottom" :height="drawerHeight">
    <a-spin :spinning="loading">
      <div class="instance-actions-list">
      <div v-for="instance in instances" :key="`${instance.daemonId}:${instance.instanceUuid}`" class="instance-action-card">
        <div class="instance-summary">
          <strong>{{ instance.nickname || instance.instanceUuid }}</strong>
          <small>{{ statusText(instance.status) }} · {{ instance.instanceUuid }}</small>
        </div>
        <div class="instance-buttons">
          <a-button v-if="hasPermission(instance, 'instance.start')" :disabled="!canStart(instance)" :icon="h(PlayCircleOutlined)" :loading="actingKey === `start:${instance.daemonId}:${instance.instanceUuid}`" @click="executeAction('start', instance)">{{ t(labelMap.start) }}</a-button>
          <a-button v-if="hasPermission(instance, 'instance.stop')" danger :disabled="!canStop(instance)" :icon="h(PauseCircleOutlined)" :loading="actingKey === `stop:${instance.daemonId}:${instance.instanceUuid}`" @click="executeAction('stop', instance)">{{ t(labelMap.stop) }}</a-button>
          <a-button v-if="hasPermission(instance, 'instance.restart')" :disabled="!canRestart(instance)" :icon="h(RedoOutlined)" :loading="actingKey === `restart:${instance.daemonId}:${instance.instanceUuid}`" @click="executeAction('restart', instance)">{{ t(labelMap.restart) }}</a-button>
          <a-button type="primary" :icon="h(CodeOutlined)" @click="toTerminal(instance)">{{ t("COLLAB_OPEN_TERMINAL") }}</a-button>
        </div>
      </div>
      </div>
      <a-empty v-if="!loading && instances.length === 0" :description="t('COLLAB_NO_MANAGEABLE_INSTANCES')" />
    </a-spin>
  </a-drawer>
</template>

<style scoped lang="scss">
.mobile-actions-fab {
  position: fixed;
  right: max(14px, env(safe-area-inset-right));
  bottom: calc(78px + env(safe-area-inset-bottom));
  z-index: 22;
  width: clamp(44px, 11vw, 52px);
  height: clamp(44px, 11vw, 52px);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
}

.instance-actions-list {
  width: min(100%, 760px);
  margin: 0 auto;
}

.mobile-instance-actions-drawer :deep(.ant-drawer-content-wrapper) {
  box-shadow: 0 -18px 48px rgba(0, 0, 0, 0.18);
}

.mobile-instance-actions-drawer :deep(.ant-drawer-header) {
  padding: 12px 16px 8px;
}

.mobile-instance-actions-drawer :deep(.ant-drawer-body) {
  padding: 10px 12px 14px;
}

.instance-action-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(260px, 0.92fr);
  gap: 12px;
  align-items: center;
  padding: clamp(12px, 2.3vw, 16px) 0;
  border-bottom: 1px solid var(--border-default);
}

.instance-summary {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
  color: var(--text-primary);
}

.instance-summary strong,
.instance-summary small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.instance-summary small {
  color: var(--text-muted);
}

.instance-buttons {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(108px, 1fr));
  gap: 8px;
  min-width: 0;
}

.instance-buttons :deep(.ant-btn) {
  min-width: 0;
  height: 38px;
  padding-inline: 10px;
}

@media (max-width: 640px) {
  .mobile-instance-actions-drawer :deep(.ant-drawer-body) {
    padding-left: 10px;
    padding-right: 10px;
  }

  .instance-action-card {
    grid-template-columns: minmax(0, 1fr);
    align-items: stretch;
    gap: 10px;
    padding: 10px 0;
  }
}

@media (max-width: 380px) {
  .instance-buttons {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .instance-buttons :deep(.ant-btn) {
    padding-inline: 6px;
  }
}
</style>

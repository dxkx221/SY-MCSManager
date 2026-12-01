<script setup lang="ts">
import { t } from "@/lang/i18n";
import { remoteInstances, remoteNodeList } from "@/services/apis";
import { computeNodeName } from "@/tools/nodes";
import DockerProxyEditor from "@/widgets/DockerProxyEditor.vue";
import { computed, onMounted, ref, watch } from "vue";

const { execute: loadNodes, state: nodes, isLoading: loadingNodes } = remoteNodeList();
const { execute: loadInstances } = remoteInstances();
const instancePageSize = 50;
const maxInstancePages = 200;
const scope = ref<"node" | "instance">("node");
const daemonId = ref<string>();
const uuid = ref<string>();
const nodesFailed = ref(false);
const instancesFailed = ref(false);
const loadingInstances = ref(false);
const containers = ref<{ label: string; value: string }[]>([]);

const nodeOptions = computed(() =>
  (nodes.value ?? []).map((node) => ({
    label: computeNodeName(node.ip, node.available, node.remarks),
    value: node.uuid,
    disabled: !node.available
  }))
);

const target = computed(() => {
  if (!daemonId.value) return;
  if (scope.value === "node") return { daemonId: daemonId.value };
  if (uuid.value) return { daemonId: daemonId.value, uuid: uuid.value };
});

async function refreshNodes() {
  nodesFailed.value = false;
  try {
    await loadNodes({ forceRequest: true, timeout: 30000 });
  } catch {
    nodesFailed.value = true;
  }
}

const instanceReload = ref(0);

watch([daemonId, scope, instanceReload], async ([node, selectedScope], _, onCleanup) => {
  uuid.value = undefined;
  containers.value = [];
  instancesFailed.value = false;
  loadingInstances.value = false;
  if (!node || selectedScope !== "instance") return;

  const controller = new AbortController();
  onCleanup(() => controller.abort());
  loadingInstances.value = true;
  const options = new Map<string, string>();
  try {
    let lastPage = 1;
    for (let page = 1; page <= lastPage; page++) {
      const result = await loadInstances({
        params: { daemonId: node, page, page_size: instancePageSize },
        signal: controller.signal,
        forceRequest: true,
        timeout: 30000
      });
      if (controller.signal.aborted) return;
      const listing = result.value;
      if (
        !listing ||
        listing.page !== page ||
        !Number.isSafeInteger(listing.maxPage) ||
        listing.maxPage < 0 ||
        listing.maxPage > maxInstancePages
      ) {
        throw new Error("Invalid instance pagination");
      }
      // Snapshot the initial page count. Later responses may shrink it, but cannot extend the scan.
      lastPage = page === 1 ? listing.maxPage : Math.min(lastPage, listing.maxPage);
      for (const instance of listing.data) {
        if (instance.config.processType === "docker") {
          const id = instance.instanceUuid;
          options.set(id, `${instance.config.nickname || id} (${id})`);
        }
      }
    }
    containers.value = [...options].map(([value, label]) => ({ label, value }));
  } catch {
    if (!controller.signal.aborted) instancesFailed.value = true;
  } finally {
    if (!controller.signal.aborted) loadingInstances.value = false;
  }
});

onMounted(refreshNodes);
</script>

<template>
  <div class="docker-proxy-settings">
    <a-typography-title :level="4">
      {{ t("TXT_CODE_DOCKER_PROXY_UI_TITLE") }}
    </a-typography-title>
    <a-typography-paragraph type="secondary">
      {{ t("TXT_CODE_DOCKER_PROXY_UI_DESCRIPTION") }}
    </a-typography-paragraph>

    <a-alert
      class="docker-proxy-notice"
      type="info"
      show-icon
      :message="t('TXT_CODE_DOCKER_PROXY_UI_DAEMON_NOTICE')"
      :description="t('TXT_CODE_DOCKER_PROXY_UI_APPLY_NOTICE')"
    />

    <a-form layout="vertical" class="docker-proxy-targets">
      <a-form-item :label="t('TXT_CODE_DOCKER_PROXY_UI_SCOPE')" html-for="docker-proxy-scope">
        <a-select id="docker-proxy-scope" v-model:value="scope" size="large">
          <a-select-option value="node">{{
            t("TXT_CODE_DOCKER_PROXY_UI_SCOPE_NODE")
          }}</a-select-option>
          <a-select-option value="instance">
            {{ t("TXT_CODE_DOCKER_PROXY_UI_SCOPE_INSTANCE") }}
          </a-select-option>
        </a-select>
      </a-form-item>
      <a-form-item :label="t('TXT_CODE_DOCKER_PROXY_UI_NODE')" html-for="docker-proxy-node">
        <a-select
          id="docker-proxy-node"
          v-model:value="daemonId"
          :options="nodeOptions"
          :loading="loadingNodes"
          :disabled="loadingNodes || nodesFailed"
          :placeholder="t('TXT_CODE_DOCKER_PROXY_UI_SELECT_NODE')"
          show-search
          option-filter-prop="label"
          size="large"
        />
      </a-form-item>
      <a-form-item
        v-if="scope === 'instance' && daemonId"
        :label="t('TXT_CODE_DOCKER_PROXY_UI_CONTAINER')"
        html-for="docker-proxy-instance"
      >
        <a-select
          id="docker-proxy-instance"
          v-model:value="uuid"
          :options="containers"
          :loading="loadingInstances"
          :disabled="loadingInstances || instancesFailed || !containers.length"
          :placeholder="t('TXT_CODE_DOCKER_PROXY_UI_SELECT_CONTAINER')"
          show-search
          option-filter-prop="label"
          size="large"
        />
      </a-form-item>
    </a-form>

    <div v-if="nodesFailed || instancesFailed" class="docker-proxy-error">
      <a-alert
        type="error"
        show-icon
        :message="
          t(
            nodesFailed
              ? 'TXT_CODE_DOCKER_PROXY_UI_NODES_ERROR'
              : 'TXT_CODE_DOCKER_PROXY_UI_CONTAINERS_ERROR'
          )
        "
      />
      <a-button size="large" @click="nodesFailed ? refreshNodes() : instanceReload++">
        {{ t("TXT_CODE_DOCKER_PROXY_UI_RETRY") }}
      </a-button>
    </div>
    <a-empty
      v-else-if="!loadingNodes && !nodeOptions.some((node) => !node.disabled)"
      :description="t('TXT_CODE_DOCKER_PROXY_UI_NO_NODES')"
    />
    <a-empty
      v-else-if="scope === 'instance' && daemonId && !loadingInstances && !containers.length"
      :description="t('TXT_CODE_DOCKER_PROXY_UI_NO_CONTAINERS')"
    />
    <DockerProxyEditor v-if="target" :key="JSON.stringify(target)" :target="target" />
  </div>
</template>

<style scoped lang="scss">
.docker-proxy-settings {
  max-width: 880px;
}

.docker-proxy-notice {
  margin-bottom: 20px;
}

.docker-proxy-targets {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
  column-gap: 16px;
}

.docker-proxy-error {
  display: grid;
  justify-items: start;
  gap: 12px;
}

.docker-proxy-error .ant-btn {
  min-height: 44px;
}
</style>

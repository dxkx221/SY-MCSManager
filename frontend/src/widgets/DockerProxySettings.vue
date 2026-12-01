<script setup lang="ts">
import { t } from "@/lang/i18n";
import { remoteInstances, remoteNodeList } from "@/services/apis";
import {
  getDockerProxy,
  saveDockerProxy,
  type DockerProxyTarget
} from "@/services/apis/dockerProxy";
import { computeNodeName } from "@/tools/nodes";
import DockerProxyEditor from "@/widgets/DockerProxyEditor.vue";
import { ReloadOutlined } from "@ant-design/icons-vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

interface TargetRow {
  id: string;
  label: string;
  target: DockerProxyTarget;
  enabled?: boolean;
}

interface TargetGroup {
  node: TargetRow;
  containers: TargetRow[];
  available: boolean;
  listingFailed: boolean;
}

type SaveKind = "connection" | "auth";

const editor = ref<InstanceType<typeof DockerProxyEditor>>();
const groups = ref<TargetGroup[]>([]);
const selected = ref(new Set<string>());
const listing = ref(false);
const nodesFailed = ref(false);
const reading = ref(false);
const saving = ref<SaveKind | "toggle">();
const previewing = ref(false);
const readError = ref("");
const batchResult = ref<{ succeeded: number; failed: { row: TargetRow; reason?: string }[] }>();
const controller = new AbortController();

const nodes = computed(() => groups.value.filter((group) => group.available).map((g) => g.node));
const containers = computed(() => groups.value.flatMap((group) => group.containers));
const selectedRows = computed(() =>
  nodesFailed.value
    ? []
    : [...nodes.value, ...containers.value].filter((row) => selected.value.has(row.id))
);
const previewTarget = computed(() => {
  const row = selectedRows.value[0];
  return (
    row && groups.value.find((group) => group.node.target.daemonId === row.target.daemonId)?.node
  );
});
const busy = computed(() => listing.value || reading.value || !!saving.value || previewing.value);

async function forEachLimited<T>(items: T[], operation: (item: T) => Promise<void>) {
  const pending = items.values();
  await Promise.all(
    Array.from({ length: Math.min(4, items.length) }, async () => {
      for (const item of pending) {
        if (controller.signal.aborted) return;
        await operation(item);
      }
    })
  );
}

async function loadContainers(node: TargetRow): Promise<TargetRow[]> {
  const { execute } = remoteInstances();
  const results = new Map<string, TargetRow>();
  let lastPage = 1;
  for (let page = 1; page <= lastPage; page++) {
    const { value: listing } = await execute({
      params: { daemonId: node.target.daemonId, page, page_size: 50 },
      forceRequest: true,
      timeout: 30000,
      signal: controller.signal
    });
    if (controller.signal.aborted) break;
    if (
      !listing ||
      listing.page !== page ||
      !Number.isSafeInteger(listing.maxPage) ||
      listing.maxPage < 0 ||
      listing.maxPage > 200
    ) {
      throw new Error("Invalid instance pagination");
    }
    lastPage = page === 1 ? listing.maxPage : Math.min(lastPage, listing.maxPage);
    for (const instance of listing.data) {
      if (instance.config.processType !== "docker") continue;
      const uuid = instance.instanceUuid;
      const id = `${node.id}:${uuid}`;
      results.set(id, {
        id,
        label: instance.config.nickname || uuid,
        target: { daemonId: node.target.daemonId, uuid }
      });
    }
  }
  return [...results.values()];
}

async function refreshTargets() {
  if (busy.value) return;
  listing.value = true;
  nodesFailed.value = false;
  readError.value = "";
  try {
    const { value } = await remoteNodeList().execute({
      forceRequest: true,
      timeout: 30000,
      signal: controller.signal
    });
    if (!value) throw new Error("Missing node list");
    groups.value = value.map((node) => ({
      node: {
        id: node.uuid,
        label: computeNodeName(node.ip, node.available, node.remarks),
        target: { daemonId: node.uuid }
      },
      available: node.available,
      containers: [],
      listingFailed: false
    }));
    await forEachLimited(
      groups.value.filter((group) => group.available),
      async (group) => {
        await Promise.all([
          loadContainers(group.node).then(
            (rows) => {
              group.containers = rows;
            },
            () => {
              group.listingFailed = true;
            }
          ),
          readConfig(group.node).catch(() => undefined)
        ]);
      }
    );
    selected.value = new Set(selectedRows.value.map((row) => row.id));
  } catch {
    if (!controller.signal.aborted) nodesFailed.value = true;
  } finally {
    listing.value = false;
  }
}

function countSelected(rows: TargetRow[]) {
  return rows.filter((row) => selected.value.has(row.id)).length;
}

function toggleRows(rows: TargetRow[]) {
  if (busy.value) return;
  const remove = countSelected(rows) === rows.length;
  for (const row of rows) {
    if (remove) selected.value.delete(row.id);
    else selected.value.add(row.id);
  }
}

async function readConfig(row: TargetRow) {
  const config = await getDockerProxy(row.target, controller.signal);
  if (!config) throw new Error("Missing proxy configuration");
  row.enabled = config.enabled === true;
  return config;
}

async function loadRow(row: TargetRow) {
  if (busy.value) return;
  reading.value = true;
  readError.value = "";
  try {
    const config = await readConfig(row);
    if (!controller.signal.aborted) {
      editor.value?.load(config);
      selected.value = new Set([row.id]);
    }
  } catch {
    if (!controller.signal.aborted) readError.value = t("TXT_CODE_DOCKER_PROXY_UI_LOAD_ERROR");
  } finally {
    reading.value = false;
  }
}

async function saveRows(
  kind: SaveKind | "toggle",
  patch: IGlobalInstanceDockerProxyConfig,
  targets: TargetRow[] = selectedRows.value
) {
  if (busy.value || nodesFailed.value || !targets.length) return;
  saving.value = kind;
  batchResult.value = undefined;
  readError.value = "";
  let succeeded = 0;
  const failed: { row: TargetRow; reason?: string }[] = [];
  try {
    await forEachLimited(targets, async (row) => {
      try {
        const current = await readConfig(row);
        if (controller.signal.aborted) return;
        // The native PUT replaces public fields and preserves omitted secrets.
        const data = {
          enabled: current.enabled,
          source: current.source,
          protocol: current.protocol,
          host: current.host,
          port: current.port,
          noProxy: current.noProxy,
          apiMethod: current.apiMethod,
          apiFieldPath: current.apiFieldPath,
          authEnabled: current.authEnabled,
          username: current.username,
          ...patch
        };
        if (
          kind !== "auth" &&
          data.enabled &&
          data.source === "api" &&
          (data.apiUrl === "" || (!data.apiUrl && !current.hasApiUrl))
        ) {
          failed.push({ row, reason: t("TXT_CODE_DOCKER_PROXY_UI_API_URL_MISSING") });
          return;
        }
        const saved = await saveDockerProxy(row.target, data);
        if (!saved) throw new Error("Missing saved proxy configuration");
        row.enabled = saved.enabled === true;
        succeeded++;
      } catch {
        failed.push({ row });
      }
    });
    if (controller.signal.aborted) return;
    batchResult.value = { succeeded, failed };
    if (failed.length && kind !== "toggle") {
      selected.value = new Set(failed.map(({ row }) => row.id));
    } else if (kind !== "toggle") {
      editor.value?.clearSecrets(kind);
    }
  } finally {
    saving.value = undefined;
  }
}

onMounted(refreshTargets);
onBeforeUnmount(() => controller.abort());
</script>

<template>
  <div class="docker-proxy-settings">
    <a-typography-title :level="4">{{ t("TXT_CODE_DOCKER_PROXY_UI_TITLE") }}</a-typography-title>
    <a-typography-paragraph type="secondary">
      {{ t("TXT_CODE_DOCKER_PROXY_UI_BATCH_DESCRIPTION") }}
    </a-typography-paragraph>
    <a-alert
      class="docker-proxy-notice"
      type="info"
      show-icon
      :message="t('TXT_CODE_DOCKER_PROXY_UI_START_NOTICE')"
      :description="t('TXT_CODE_DOCKER_PROXY_UI_ALLOWLIST_NOTICE')"
    />

    <DockerProxyEditor
      ref="editor"
      v-model:previewing="previewing"
      :disabled="listing || reading || !!saving"
      :preview-node="previewTarget"
      :target-count="selectedRows.length"
      @save="saveRows"
    />

    <a-divider />
    <div class="proxy-toolbar">
      <a-typography-title :level="5">{{ t("TXT_CODE_DOCKER_PROXY_UI_SCOPE") }}</a-typography-title>
      <a-button size="large" :loading="listing" :disabled="busy" @click="refreshTargets">
        <template #icon><ReloadOutlined /></template>
        {{ t("TXT_CODE_DOCKER_PROXY_UI_REFRESH") }}
      </a-button>
    </div>
    <a-alert v-if="readError" type="error" show-icon :message="readError" />
    <a-alert
      v-if="nodesFailed"
      type="error"
      show-icon
      :message="t('TXT_CODE_DOCKER_PROXY_UI_NODES_ERROR')"
    />
    <a-spin :spinning="listing">
      <section class="proxy-list" :aria-label="t('TXT_CODE_DOCKER_PROXY_UI_SCOPE_NODE')">
        <div class="proxy-toolbar">
          <a-checkbox
            :checked="nodes.length > 0 && countSelected(nodes) === nodes.length"
            :indeterminate="countSelected(nodes) > 0 && countSelected(nodes) < nodes.length"
            :disabled="busy || !nodes.length || nodesFailed"
            @change="toggleRows(nodes)"
            >{{ t("TXT_CODE_DOCKER_PROXY_UI_SCOPE_NODE") }}</a-checkbox
          >
          <a-typography-text type="secondary"
            >{{ countSelected(nodes) }} / {{ nodes.length }}</a-typography-text
          >
        </div>
        <a-empty
          v-if="!listing && !nodesFailed && !nodes.length"
          :description="t('TXT_CODE_DOCKER_PROXY_UI_NO_NODES')"
        />
        <div v-for="group in groups" :key="group.node.id" class="proxy-row">
          <a-checkbox
            class="proxy-row-name"
            :checked="selected.has(group.node.id)"
            :disabled="busy || nodesFailed || !group.available"
            @change="toggleRows([group.node])"
            >{{ group.node.label }}</a-checkbox
          >
          <a-tag
            v-if="group.node.enabled !== undefined"
            :color="group.node.enabled ? 'success' : undefined"
          >
            {{
              t(group.node.enabled ? "TXT_CODE_DOCKER_PROXY_UI_ON" : "TXT_CODE_DOCKER_PROXY_UI_OFF")
            }}
          </a-tag>
          <a-button
            size="large"
            :disabled="busy || nodesFailed || !group.available"
            @click="loadRow(group.node)"
          >
            {{ t("TXT_CODE_DOCKER_PROXY_UI_LOAD_EDITOR") }}
          </a-button>
          <a-button
            v-if="group.node.enabled !== undefined"
            size="large"
            :disabled="busy || nodesFailed || !group.available"
            @click="saveRows('toggle', { enabled: !group.node.enabled }, [group.node])"
            >{{
              t(
                group.node.enabled
                  ? "TXT_CODE_DOCKER_PROXY_UI_TURN_OFF"
                  : "TXT_CODE_DOCKER_PROXY_UI_TURN_ON"
              )
            }}</a-button
          >
        </div>
      </section>

      <section class="proxy-list" :aria-label="t('TXT_CODE_DOCKER_PROXY_UI_CONTAINERS')">
        <div class="proxy-toolbar">
          <a-checkbox
            :checked="containers.length > 0 && countSelected(containers) === containers.length"
            :indeterminate="
              countSelected(containers) > 0 && countSelected(containers) < containers.length
            "
            :disabled="busy || !containers.length || nodesFailed"
            @change="toggleRows(containers)"
            >{{ t("TXT_CODE_DOCKER_PROXY_UI_CONTAINERS") }}</a-checkbox
          >
          <a-typography-text type="secondary"
            >{{ countSelected(containers) }} / {{ containers.length }}</a-typography-text
          >
        </div>
        <a-empty
          v-if="
            !listing &&
            !nodesFailed &&
            nodes.length &&
            !containers.length &&
            !groups.some((g) => g.listingFailed)
          "
          :description="t('TXT_CODE_DOCKER_PROXY_UI_NO_DOCKER_TARGETS')"
        />
        <template v-for="group in groups" :key="group.node.id">
          <div v-if="group.listingFailed || group.containers.length" class="proxy-group">
            <a-checkbox
              :checked="
                group.containers.length > 0 &&
                countSelected(group.containers) === group.containers.length
              "
              :indeterminate="
                countSelected(group.containers) > 0 &&
                countSelected(group.containers) < group.containers.length
              "
              :disabled="busy || nodesFailed || group.listingFailed"
              @change="toggleRows(group.containers)"
              >{{ group.node.label }}</a-checkbox
            >
            <a-alert
              v-if="group.listingFailed"
              type="error"
              show-icon
              :message="t('TXT_CODE_DOCKER_PROXY_UI_CONTAINERS_ERROR')"
            />
            <div v-for="row in group.containers" :key="row.id" class="proxy-row">
              <a-checkbox
                class="proxy-row-name"
                :checked="selected.has(row.id)"
                :disabled="busy || nodesFailed"
                :title="row.target.uuid"
                @change="toggleRows([row])"
              >
                {{ row.label }}
              </a-checkbox>
              <a-tag v-if="row.enabled !== undefined" :color="row.enabled ? 'success' : undefined">
                {{
                  t(row.enabled ? "TXT_CODE_DOCKER_PROXY_UI_ON" : "TXT_CODE_DOCKER_PROXY_UI_OFF")
                }}
              </a-tag>
              <a-button size="large" :disabled="busy || nodesFailed" @click="loadRow(row)">
                {{ t("TXT_CODE_DOCKER_PROXY_UI_LOAD_EDITOR") }}
              </a-button>
              <a-button
                v-if="row.enabled !== undefined"
                size="large"
                :disabled="busy || nodesFailed"
                @click="saveRows('toggle', { enabled: !row.enabled }, [row])"
              >
                {{
                  t(
                    row.enabled
                      ? "TXT_CODE_DOCKER_PROXY_UI_TURN_OFF"
                      : "TXT_CODE_DOCKER_PROXY_UI_TURN_ON"
                  )
                }}
              </a-button>
            </div>
          </div>
        </template>
      </section>
    </a-spin>

    <div class="proxy-apply" aria-live="polite">
      <a-typography-text type="secondary">
        {{ t("TXT_CODE_DOCKER_PROXY_UI_BATCH_HINT") }}
      </a-typography-text>
      <a-alert v-if="editor?.saveError" type="error" show-icon :message="editor.saveError" />
      <a-alert
        v-if="batchResult"
        :type="batchResult.failed.length ? 'warning' : 'success'"
        show-icon
        :message="
          t('TXT_CODE_DOCKER_PROXY_UI_BATCH_RESULT', {
            succeeded: batchResult.succeeded,
            failed: batchResult.failed.length
          })
        "
      >
        <template v-if="batchResult.failed.length" #description>
          <p>{{ t("TXT_CODE_DOCKER_PROXY_UI_SAVE_ERROR") }}</p>
          <ul>
            <li v-for="{ row, reason } in batchResult.failed" :key="row.id">
              {{
                row.target.uuid
                  ? `${groups.find((g) => g.node.id === row.target.daemonId)?.node.label || row.target.daemonId} / ${row.label}`
                  : row.label
              }}
              <template v-if="reason">— {{ reason }}</template>
            </li>
          </ul>
        </template>
      </a-alert>
      <div class="proxy-toolbar">
        <a-button
          type="primary"
          size="large"
          :disabled="busy || nodesFailed || !selectedRows.length"
          :loading="saving === 'connection'"
          @click="editor?.submit('connection')"
        >
          {{ t("TXT_CODE_DOCKER_PROXY_UI_SAVE_CONNECTION", { count: selectedRows.length }) }}
        </a-button>
        <a-button
          size="large"
          :disabled="busy || nodesFailed || !selectedRows.length"
          :loading="saving === 'auth'"
          @click="editor?.submit('auth')"
        >
          {{ t("TXT_CODE_DOCKER_PROXY_UI_SAVE_AUTH", { count: selectedRows.length }) }}
        </a-button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.docker-proxy-settings {
  max-width: 880px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.docker-proxy-notice,
.proxy-list,
.proxy-group {
  margin-bottom: 16px;
}

.proxy-list,
.proxy-group {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.proxy-group {
  padding-inline-start: 12px;
}

.proxy-toolbar,
.proxy-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

.proxy-toolbar :deep(.ant-typography) {
  margin-bottom: 0;
}

.proxy-row-name {
  flex: 1 1 190px;
  min-width: 0;
}

.proxy-apply {
  display: grid;
  gap: 12px;
}

.ant-btn {
  min-height: 44px;
  max-width: 100%;
  height: auto;
  white-space: normal;
}
</style>

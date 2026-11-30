<script setup lang="ts">
import { useDockerNetworkModes } from "@/hooks/useDockerNetworkModes";
import { t } from "@/lang/i18n";
import { imageList } from "@/services/apis/envImage";
import type { NodeStatus } from "@/types";
import { computed, ref, watch } from "vue";

const props = defineProps<{
  daemonId: string;
  image: string;
  networkMode?: string;
  nodes: NodeStatus[];
}>();

const emit = defineEmits<{
  "update:daemonId": [value: string];
  "update:image": [value: string];
  "update:networkMode": [value: string];
}>();

const nodeOptions = computed(() => props.nodes.map((node) => {
  const name = node.remarks || node.ip;
  return { label: name ? `${name} (${node.uuid})` : node.uuid, value: node.uuid };
}));
const asText = (value: unknown): string => (typeof value === "string" ? value : "");

const imageOptions = ref<{ value: string }[]>([]);
const imagesLoading = ref(false);
const { networkModes, networkModesLoading, loadNetworkModes } = useDockerNetworkModes();
const networkOptions = computed(() => networkModes.value.map((value) => ({ value })));
let imageRequest = 0;

async function loadImages(daemonId: string) {
  const request = ++imageRequest;
  imageOptions.value = [];
  imagesLoading.value = Boolean(daemonId);
  if (!daemonId) return;

  try {
    const result = await imageList().execute({ method: "GET", params: { daemonId } });
    if (request !== imageRequest) return;
    const tags = new Set((result.value ?? []).flatMap((image) => image.RepoTags ?? []));
    imageOptions.value = [...tags].filter((tag) => tag && tag !== "<none>:<none>")
      .map((value) => ({ value }));
  } catch {
    // The image can still be entered manually if the node is unavailable.
  } finally {
    if (request === imageRequest) imagesLoading.value = false;
  }
}

watch(() => props.daemonId.trim(), (daemonId, _previous, onCleanup) => {
  const timer = window.setTimeout(() => {
    void loadImages(daemonId);
    if (props.networkMode !== undefined) void loadNetworkModes(daemonId);
  }, 250);

  onCleanup(() => {
    window.clearTimeout(timer);
    ++imageRequest;
    imageOptions.value = [];
    imagesLoading.value = false;
    void loadNetworkModes("");
  });
}, { immediate: true, flush: "sync" });
</script>

<template>
  <a-row :gutter="16">
    <a-col :xs="24" :sm="12">
      <a-form-item :label="t('REDEEM_ADMIN_NODE')" name="daemonId" required>
        <a-auto-complete
          :value="daemonId"
          :options="nodeOptions"
          :placeholder="t('REDEEM_DOCKER_NODE_PLACEHOLDER')"
          :aria-label="t('REDEEM_ADMIN_NODE')"
          :filter-option="false"
          allow-clear
          @update:value="emit('update:daemonId', asText($event))"
        />
      </a-form-item>
    </a-col>
    <a-col :xs="24" :sm="12">
      <a-form-item :label="t('REDEEM_ADMIN_IMAGE')" name="image" required>
        <a-auto-complete
          :value="image"
          :options="imageOptions"
          :placeholder="t('REDEEM_DOCKER_IMAGE_PLACEHOLDER')"
          :aria-label="t('REDEEM_ADMIN_IMAGE')"
          :filter-option="false"
          allow-clear
          @update:value="emit('update:image', asText($event))"
        />
        <a-typography-text v-if="imagesLoading" type="secondary" role="status">
          {{ t("REDEEM_DOCKER_LOADING_IMAGES") }}
        </a-typography-text>
      </a-form-item>
    </a-col>
  </a-row>

  <a-form-item v-if="networkMode !== undefined" :label="t('PLAN_NETWORK_MODE')" name="networkMode" required>
    <a-auto-complete
      :value="networkMode"
      :options="networkOptions"
      :placeholder="t('PLAN_NETWORK_MODE_PLACEHOLDER')"
      :aria-label="t('PLAN_NETWORK_MODE')"
      :filter-option="false"
      allow-clear
      @update:value="emit('update:networkMode', asText($event))"
    />
    <a-typography-text type="secondary" role="status">
      {{ t(networkModesLoading ? 'REDEEM_DOCKER_LOADING_NETWORKS' : 'PLAN_NETWORK_MODE_HINT') }}
    </a-typography-text>
  </a-form-item>
</template>

<script setup lang="ts">
import { useLayoutCardTools } from "@/hooks/useCardTools";

import { t } from "@/lang/i18n";
import type { LayoutCard } from "@/types";
import { computed, onMounted } from "vue";

import { userInfoApi } from "@/services/apis/index";

const props = defineProps<{
  card: LayoutCard;
}>();

const { execute, state, isLoading } = userInfoApi();

const getInstanceList = async () => {
  await execute({
    params: {
      advanced: true
    }
  });
};

const { getMetaValue } = useLayoutCardTools(props.card);

const type = getMetaValue<string>("type");

const computedStatusList = computed(() => {
  if (!state.value?.instances) return [];

  return [
    {
      type: "instance_all",
      title: t("TXT_CODE_53745cc0"),
      value: state.value.instances.length
    },
    {
      type: "instance_running",
      title: t("TXT_CODE_7638590c"),
      value: state.value.instances.filter((e) => e.status == 3).length
    },
    {
      type: "instance_stop",
      title: t("TXT_CODE_9bc7f49e"),
      value: state.value.instances.filter((e) => e.status == 0).length
    },
    {
      type: "instance_error",
      title: t("TXT_CODE_ecf17071"),
      value: state.value.instances.filter((e) => e.status == -1 || e.status == 1 || e.status == 2)
        .length
    }
  ];
});

const realStatus = computed(() => computedStatusList.value.find((v) => v.type === type));
onMounted(() => {
  getInstanceList();
});
</script>

<template>
  <CardPanel class="StatusBlock" style="height: 100%">
    <template #title>{{ card.title }}</template>
    <template #body>
      <a-typography-text class="color-info">
        {{ realStatus?.title || (isLoading ? "" : "--") }}
      </a-typography-text>
      <div class="value">
        <span v-if="isLoading" class="sk-bar" />
        <template v-else>{{ realStatus?.value ?? "--" }}</template>
      </div>
    </template>
  </CardPanel>
</template>

<style lang="scss" scoped>
.StatusBlock {
  .value {
    font-weight: 800;
    font-size: var(--font-h1);
    margin-top: 4px;
    min-height: 1.2em;
  }

  /* 数据未就绪时的占位条，避免数字位置一片空白 */
  .sk-bar {
    display: inline-block;
    vertical-align: middle;
    width: 56px;
    height: 26px;
    border-radius: 6px;
    background: linear-gradient(
      90deg,
      rgba(120, 140, 155, 0.1),
      rgba(120, 140, 155, 0.24),
      rgba(120, 140, 155, 0.1)
    );
    background-size: 200% 100%;
    animation: sk-shimmer 1.1s ease-in-out infinite;
  }
}

@keyframes sk-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}
</style>

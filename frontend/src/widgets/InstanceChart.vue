<script setup lang="ts">
import type { LayoutCard } from "@/types";
import { useOverviewChart } from "../hooks/useOverviewChart";
import { getRandomId } from "@/tools/randId";
import { watch } from "vue";
import { useOverviewInfo } from "@/hooks/useOverviewInfo";

defineProps<{
  card: LayoutCard;
}>();

const domId = getRandomId();
const { state } = useOverviewInfo();

const chart = useOverviewChart(domId);

watch(state, (overview) => {
  const samples = overview?.chart.request ?? [];
  const source = samples.map(({ runningInstance }, index) => ({
    runningInstance,
    time: `${samples.length - 1 - index}s`
  }));
  chart.setOption({
    yAxis: {
      max: Math.max(1, overview?.totalInstance ?? 0)
    },
    dataset: {
      dimensions: ["time", "runningInstance"],
      source
    }
  });
}, { immediate: true });
</script>

<template>
  <CardPanel class="CardWrapper" style="height: 100%">
    <template #title>{{ card.title }}</template>
    <template #body>
      <div :id="domId" :style="{ width: '100%', height: card.height }"></div>
    </template>
  </CardPanel>
</template>

<style lang="scss" scoped></style>

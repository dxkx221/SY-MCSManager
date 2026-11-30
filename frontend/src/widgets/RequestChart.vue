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
  let max = 1;
  const source = samples.map(({ value }, index) => {
    max = Math.max(max, value);
    return { time: `${samples.length - 1 - index}s`, value };
  });
  chart.setOption({
    yAxis: {
      max
    },
    dataset: {
      dimensions: ["time", "value"],
      source
    }
  });
}, { immediate: true });
</script>

<template>
  <CardPanel class="CardWrapper" style="height: 100%">
    <template #title>{{ card.title }}</template>
    <template #body>
      <div :id="domId" :style="{ width: '100%', height: '100%' }"></div>
    </template>
  </CardPanel>
</template>

<style lang="scss" scoped></style>

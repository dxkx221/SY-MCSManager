<script setup lang="ts">
import { useAppStateStore } from "@/stores/useAppStateStore";
import { useLayoutConfigStore } from "@/stores/useLayoutConfig";
import { useBreakpoints, useDocumentVisibility } from "@vueuse/core";
import { computed, onMounted, ref, watch } from "vue";

const { state: appState, isLogged } = useAppStateStore();
const { getSettingsConfig } = useLayoutConfigStore();
const visibility = useDocumentVisibility();
const breakpoints = useBreakpoints({ phone: 421, tablet: 769 });
const isPhone = breakpoints.smaller("phone");
const isTablet = breakpoints.smaller("tablet");
const watermarkEnabled = ref(false);
const now = ref(new Date());
const host = window.location.host;

const visible = computed(() => isLogged.value && watermarkEnabled.value);
const tile = computed(() => {
  if (isPhone.value) return { width: 190, height: 150, fontSize: 12 };
  if (isTablet.value) return { width: 250, height: 190, fontSize: 14 };
  return { width: 360, height: 250, fontSize: 14 };
});

function formatTime(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const watermarkStyle = computed(() => {
  if (!visible.value) return {};
  const { width, height, fontSize } = tile.value;
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 4;
  const context = canvas.getContext("2d");
  if (!context) return {};

  context.scale(2, 2);
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "rgba(70, 58, 84, 0.38)";
  context.shadowColor = "rgba(255, 255, 255, 0.76)";
  context.shadowOffsetY = 1;

  const account = appState.userInfo?.userName || "MCSManager";
  const timestamp = formatTime(now.value);
  const spacing = fontSize * 1.45;
  const maxWidth = width * 0.84;
  const fontFamily = '"Microsoft YaHei UI", "PingFang SC", sans-serif';

  const drawTile = (x: number, y: number) => {
    context.save();
    context.translate(x, y);
    context.rotate(-Math.PI / 10);
    context.font = `700 ${fontSize}px ${fontFamily}`;
    context.fillText(host, 0, -spacing, maxWidth);
    context.font = `600 ${fontSize * 0.96}px ${fontFamily}`;
    context.globalAlpha = 0.92;
    context.fillText(account, 0, 0, maxWidth);
    context.font = `600 ${fontSize * 0.92}px ${fontFamily}`;
    context.globalAlpha = 0.82;
    context.fillText(timestamp, 0, spacing, maxWidth);
    context.restore();
  };

  drawTile(width / 2, height / 2);
  drawTile(0, height * 1.5);
  drawTile(width, height * 1.5);

  return {
    backgroundImage: `url(${canvas.toDataURL()})`,
    backgroundSize: `${width}px ${height * 2}px`
  };
});

onMounted(async () => {
  const settings = await getSettingsConfig();
  watermarkEnabled.value = settings?.theme?.watermarkEnabled !== false;
});

watch([visible, visibility], ([enabled, state], _, onCleanup) => {
  if (!enabled || state !== "visible") return;
  const updateTime = () => (now.value = new Date());
  updateTime();
  const timer = window.setInterval(updateTime, 1000);
  onCleanup(() => window.clearInterval(timer));
});
</script>

<template>
  <Teleport to="body">
    <div v-if="visible" class="watermark-overlay" :style="watermarkStyle" aria-hidden="true" />
  </Teleport>
</template>

<style scoped>
.watermark-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  pointer-events: none;
  user-select: none;
  background-repeat: repeat;
}
</style>

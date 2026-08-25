<script setup lang="ts">
import { useAppStateStore } from "@/stores/useAppStateStore";
import { useLayoutConfigStore } from "@/stores/useLayoutConfig";
import { computed, onMounted, onUnmounted, ref } from "vue";

const { state: appState } = useAppStateStore();
const { getSettingsConfig } = useLayoutConfigStore();

const host = ref(window.location.host);
const now = ref(new Date());
const viewport = ref({ width: window.innerWidth, height: window.innerHeight });
let timer: ReturnType<typeof setInterval> | null = null;

const isLogged = computed(() => (appState?.userInfo?.permission ?? 0) > 0);
const watermarkEnabled = ref(true);
const username = computed(() => appState?.userInfo?.userName || "");

const timeStr = computed(() => {
  const d = now.value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
});

const watermarkLayout = computed(() => {
  const account = username.value || "MCSManager";
  const { width, height } = viewport.value;
  const mobile = width <= 420;
  const tablet = width <= 768;
  const cellWidth = mobile ? 190 : tablet ? 250 : 360;
  const cellHeight = mobile ? 150 : tablet ? 190 : 250;
  const inset = mobile ? 110 : tablet ? 140 : 180;
  const columns = Math.ceil((width + inset * 2) / cellWidth) + 1;
  const rows = Math.ceil((height + inset * 2) / cellHeight) + 1;

  return {
    style: {
      "--watermark-columns": String(columns),
      "--watermark-cell-width": `${cellWidth}px`,
      "--watermark-cell-height": `${cellHeight}px`,
      "--watermark-inset": `${inset}px`
    },
    items: Array.from({ length: columns * rows }, (_, index) => ({
      id: index,
      shifted: Math.floor(index / columns) % 2 === 1,
      host: host.value,
      account,
      time: timeStr.value
    }))
  };
});

function updateViewport() {
  viewport.value = { width: window.innerWidth, height: window.innerHeight };
}

onMounted(async () => {
  host.value = window.location.host;
  updateViewport();
  window.addEventListener("resize", updateViewport, { passive: true });
  try {
    const cfg = await getSettingsConfig();
    watermarkEnabled.value = cfg?.theme?.watermarkEnabled !== false;
  } catch {
    /* default on */
  }
  timer = setInterval(() => {
    now.value = new Date();
  }, 1000);
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
  window.removeEventListener("resize", updateViewport);
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isLogged && watermarkEnabled"
      class="watermark-overlay"
      :style="watermarkLayout.style"
      aria-hidden="true"
    >
      <div
        v-for="item in watermarkLayout.items"
        :key="item.id"
        class="watermark-cell"
        :class="{ 'watermark-cell-shifted': item.shifted }"
      >
        <div class="watermark-tile">
          <div class="watermark-line watermark-host">{{ item.host }}</div>
          <div class="watermark-line watermark-account">{{ item.account }}</div>
          <div class="watermark-line watermark-time">{{ item.time }}</div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
.watermark-overlay {
  position: fixed;
  inset: calc(-1 * var(--watermark-inset));
  z-index: 9999;
  pointer-events: none;
  overflow: hidden;
  user-select: none;
  display: grid;
  grid-template-columns: repeat(var(--watermark-columns), var(--watermark-cell-width));
  grid-auto-rows: var(--watermark-cell-height);
  place-content: center;
  align-items: center;
  justify-items: center;
  opacity: 1;
}

.watermark-cell {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.watermark-cell-shifted {
  transform: translateX(calc(var(--watermark-cell-width) / 2));
}

.watermark-tile {
  width: 270px;
  min-height: 82px;
  padding: 10px 16px;
  box-sizing: border-box;
  transform: rotate(-18deg);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border-radius: 12px;
  color: rgba(70, 58, 84, 0.36);
  font-family:
    "Microsoft YaHei UI", "PingFang SC", "Hiragino Sans GB", "幼圆", "YouYuan", sans-serif;
  font-size: clamp(13px, 0.9vw, 16px);
  font-weight: 600;
  letter-spacing: 0;
  line-height: 1.25;
  text-align: center;
  text-shadow:
    0 1px 0 rgba(255, 255, 255, 0.72),
    0 0 12px rgba(255, 255, 255, 0.36);
}

.watermark-line {
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.watermark-host {
  font-size: 1em;
  font-weight: 700;
}

.watermark-account {
  font-size: 0.96em;
  opacity: 0.92;
}

.watermark-time {
  font-size: 0.92em;
  letter-spacing: 0;
  opacity: 0.82;
}

:global(body.app-dark-theme) .watermark-tile,
:global(body.app-dark-extend-theme) .watermark-tile {
  color: rgba(238, 242, 255, 0.32);
  text-shadow:
    0 1px 1px rgba(0, 0, 0, 0.48),
    0 0 16px rgba(76, 99, 145, 0.32);
}

:global(body.app-light-theme) .watermark-tile,
:global(body.app-light-extend-theme) .watermark-tile {
  color: rgba(70, 58, 84, 0.38);
  text-shadow:
    0 1px 0 rgba(255, 255, 255, 0.76),
    0 0 12px rgba(255, 255, 255, 0.38);
}

@media (max-width: 768px) {
  .watermark-overlay {
    inset: calc(-1 * var(--watermark-inset));
  }

  .watermark-tile {
    width: 220px;
    min-height: 74px;
    padding: 9px 13px;
    font-size: 14px;
    color: rgba(70, 58, 84, 0.38);
  }
}

@media (max-width: 420px) {
  .watermark-overlay {
    inset: calc(-1 * var(--watermark-inset));
  }

  .watermark-tile {
    width: 176px;
    min-height: 66px;
    font-size: 12px;
  }
}
</style>

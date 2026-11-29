<script setup lang="ts">
import { t } from "@/lang/i18n";
import { computed } from "vue";

const props = defineProps<{
  text?: string;
}>();

const content = computed(() => String(props.text || "").trim());
</script>

<template>
  <div v-if="content" class="terminal-notice-bar" role="note">
    <span class="terminal-notice-bar__badge">{{ t("TXT_CODE_terminal_marquee_badge") }}</span>
    <div class="terminal-notice-bar__viewport">
      <div
        class="terminal-notice-bar__track"
        :style="{ '--terminal-notice-duration': `${Math.max(12, Math.min(30, content.length / 1.7))}s` }"
      >
        <span class="terminal-notice-bar__text">{{ content }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.terminal-notice-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 46px;
  padding: 10px 14px;
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  background:
    linear-gradient(135deg, rgba(202, 95, 126, 0.1), rgba(255, 247, 252, 0.72) 38%, rgba(82, 114, 138, 0.08));
  box-shadow: 0 8px 24px rgba(25, 38, 56, 0.06);
  backdrop-filter: blur(14px);
}

.terminal-notice-bar__badge {
  flex: 0 0 auto;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-primary);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0;
}

.terminal-notice-bar__viewport {
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.terminal-notice-bar__track {
  display: block;
  align-items: center;
  width: max-content;
  max-width: 100%;
}

.terminal-notice-bar__text {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.5;
}

@media (max-width: 720px) {
  .terminal-notice-bar {
    // 手机上这条公告是和终端抢高度的，压到最低可读尺寸即可，
    // 不要再用桌面的 46px 最小高度。
    gap: 8px;
    padding: 6px 10px;
    min-height: 34px;
    border-radius: 10px;
  }

  .terminal-notice-bar__badge {
    padding: 2px 8px;
    font-size: 11px;
  }

  .terminal-notice-bar__text {
    font-size: 12px;
    line-height: 1.4;
  }
}
</style>

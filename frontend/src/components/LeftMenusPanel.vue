<script setup lang="ts">
import { useScreen } from "@/hooks/useScreen";
import { t } from "@/lang/i18n";
import { computed, ref, type FunctionalComponent } from "vue";
import LeftMenuBtn from "./LeftMenuBtn.vue";

const { isPhone } = useScreen();

interface LeftMenuItem {
  title: string;
  key: string;
  icon?: FunctionalComponent;
  click?: () => void;
}

const props = defineProps<{ menus: LeftMenuItem[] }>();
const selectedKey = ref<string>();
const activeKey = computed(() =>
  props.menus.find((item) => item.key === selectedKey.value)?.key ?? props.menus[0]?.key
);

function setActiveKey(key: string) {
  const item = props.menus.find((menu) => menu.key === key);
  if (!item) return;
  selectedKey.value = item.key;
  item.click?.();
}

defineExpose({ setActiveKey });
</script>

<template>
  <div :class="isPhone ? 'mobile-menu-body' : 'menu-body'">
    <label v-if="isPhone && menus.length" class="section-picker">
      <span>{{ t('TXT_CODE_b5c7b82d') }}</span>
      <select :value="activeKey" @change="setActiveKey(($event.target as HTMLSelectElement).value)">
        <option v-for="item in menus" :key="item.key" :value="item.key">{{ item.title }}</option>
      </select>
    </label>
    <nav v-else-if="menus.length" class="left-menu" :aria-label="t('TXT_CODE_b5c7b82d')">
      <button
        v-for="item in menus"
        :key="item.key"
        type="button"
        class="section-button"
        :aria-current="activeKey === item.key ? 'true' : undefined"
        @click="setActiveKey(item.key)"
      >
        <LeftMenuBtn :title="item.title" :icon="item.icon" :is-active="activeKey === item.key" />
      </button>
    </nav>
    <div v-if="activeKey" class="section-content" :class="{ 'right-content': !isPhone }">
      <slot :name="activeKey" />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.menu-body {
  display: grid;
  grid-template-columns: minmax(0, min(210px, 30%)) minmax(0, 1fr);
  align-items: start;
}

.left-menu {
  min-width: 0;
  display: grid;
  gap: 4px;
  padding: 12px;
  background: var(--surface-inner, var(--background-color-white));
  border-inline-end: 1px solid var(--border-subtle, var(--card-border-color));
}

.section-button {
  min-width: 0;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: start;
  cursor: pointer;
}

.section-content {
  min-width: 0;
  text-align: start;
}

.section-picker {
  display: grid;
  gap: 6px;
  margin-bottom: 12px;
  color: var(--text-secondary, var(--text-color));
}

.section-picker select {
  width: 100%;
  min-height: 44px;
  padding: 6px 12px;
  border: 1px solid var(--border-subtle, var(--card-border-color));
  border-radius: 10px;
  background: var(--surface-inner, var(--background-color-white));
  color: var(--text-primary, var(--text-color));
  font: inherit;
  font-size: max(16px, 1em);
}

.mobile-menu-body {
  margin: 8px 16px 16px;
}

@media (max-width: 480px) {
  .mobile-menu-body {
    margin-inline: 8px;
  }
}
</style>

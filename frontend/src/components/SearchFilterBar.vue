<script setup lang="ts">
import { SearchOutlined } from "@ant-design/icons-vue";
import { computed } from "vue";

type SearchFilterValue = string | number | boolean;

const props = withDefaults(
  defineProps<{
    /** 搜索关键字（v-model） */
    modelValue?: string;
    /** 左侧筛选值（v-model:filter），不传则不渲染筛选器 */
    filter?: SearchFilterValue;
    filterOptions?: { label: string; value: SearchFilterValue }[];
    /** 筛选器的语义标签，如「状态」「权限」，仅用于无障碍与提示 */
    filterLabel?: string;
    placeholder?: string;
    /** true：输入/切换筛选即时触发 search；false：只在回车时触发 */
    live?: boolean;
  }>(),
  {
    modelValue: "",
    filter: "",
    filterOptions: () => [],
    filterLabel: "",
    placeholder: "",
    live: true
  }
);

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
  (e: "update:filter", value: SearchFilterValue): void;
  (e: "search"): void;
}>();

/**
 * 统一的「筛选 + 搜索」条。
 *
 * 之前实例列表、用户管理、节点管理、选择实例弹窗各写了一套 a-input-group compact：
 * 下拉和输入框被粘成同一个圆角框、宽度各写死一个 80/90/100px，
 * 而且筛选器清一色显示「所有」，看不出到底在筛什么（状态？权限？）。
 * 这里收成一个组件：两个控件分开留 8px 间距、高度一致，
 * 筛选器带 aria-label / title 说明语义，选项文案由调用方给出。
 */
const keyword = computed<string>({
  get: () => props.modelValue ?? "",
  set: (value) => {
    emit("update:modelValue", value ?? "");
    if (props.live) emit("search");
  }
});

// 注意：a-select 的 value 类型（SelectValue）不含 boolean，但节点状态筛选用的就是
// true/false，因此这里用 any 承接，避免为了类型好看去改调用方的语义。
const filterValue = computed<any>({
  get: () => props.filter ?? "",
  set: (value: SearchFilterValue) => {
    emit("update:filter", value);
    emit("search");
  }
});
</script>

<template>
  <div class="search-filter-bar">
    <a-select
      v-if="filterOptions.length > 0"
      v-model:value="filterValue"
      class="search-filter-bar__select"
      :aria-label="filterLabel"
      :title="filterLabel"
      :options="filterOptions as any"
      :popup-match-select-width="false"
    />
    <a-input
      v-model:value="keyword"
      class="search-filter-bar__input"
      :placeholder="placeholder"
      allow-clear
      @press-enter="emit('search')"
    >
      <template #suffix>
        <SearchOutlined class="search-filter-bar__icon" />
      </template>
    </a-input>
  </div>
</template>

<style lang="scss" scoped>
.search-filter-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-width: 0;

  &__select {
    flex: 0 0 auto;
    width: 108px;
    min-width: 0;

    /* 胶囊形，和工具栏卡片的圆角呼应；主题里全局是 10px !important，
       这里用同等 !important + 更高特异性覆盖 */
    :deep(.ant-select-selector) {
      border-radius: 999px !important;
    }
  }

  &__input {
    flex: 1 1 auto;
    min-width: 0;
    border-radius: 999px !important;
  }

  &__icon {
    color: var(--text-muted, var(--color-gray-6));
    font-size: 13px;
  }
}

@media (max-width: 480px) {
  .search-filter-bar__select {
    width: 92px;
  }
}
</style>

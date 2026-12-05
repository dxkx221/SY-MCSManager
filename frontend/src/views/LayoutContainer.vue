<script setup lang="ts">
import LayoutCardComponent from "@/components//LayoutCard.vue";
import NewCardList from "@/components//NewCardList/index.vue";
import PlaceHolderCard from "@/components//PlaceHolderCard.vue";
import CardOperator from "@/components/CardOperator.vue";
import { useCardDragMove } from "@/hooks/useCardDragMove";
import { PLACE_HOLDER_CARD, useCardLayoutComputed } from "@/hooks/useCardLayoutComputed";
import { useMouseEnter } from "@/hooks/useMouseEnter";
import { useScreen } from "@/hooks/useScreen";
import { useLayoutConfigStore } from "@/stores/useLayoutConfig";
import { useLayoutContainerStore } from "@/stores/useLayoutContainerStore";
import { useRouterParams } from "../hooks/useRouterParams";
import { computed } from "vue";
import { t } from "@/lang/i18n";

const { containerState, changeDesignMode } = useLayoutContainerStore();
const { currentRoutePath } = useRouterParams();
const { getPageLayoutConfig } = useLayoutConfigStore();
const currentLayoutConfig = computed(() => getPageLayoutConfig(currentRoutePath.value));
const { computedLayout } = useCardLayoutComputed(currentLayoutConfig);
const { isPhone } = useScreen();

const {
  dragover,
  dragleave,
  drop,
  dragstart,
  dropToNewArea,
  dragenter,
  newAreaDragenter,
  newAreaDragleave
} = useCardDragMove();

const { targetId, handleMouseEnter, handleMouseLeave } = useMouseEnter();

const showCardOperator = (card: ILayoutCard) => {
  return (
    card.type != PLACE_HOLDER_CARD && containerState.isDesignMode && targetId.value === card.id
  );
};

const computedSingleSettings = computed(
  () => currentLayoutConfig.value.length === 1 && currentLayoutConfig.value[0].type === "Settings"
);

const getAdaptiveSpan = (width: number, breakpoint: "md" | "lg" | "xl" | "xxl") => {
  const span = Math.min(24, Math.max(1, width * 2));

  if (breakpoint === "md") {
    return span <= 6 ? 12 : 24;
  }

  if (breakpoint === "lg") {
    if (span <= 6) return 8;
    if (span <= 8) return 12;
    return 24;
  }

  if (breakpoint === "xl") {
    if (span <= 6) return 6;
    if (span <= 8) return 8;
    if (span <= 12) return 12;
    return 24;
  }

  return span;
};
</script>

<template>
  <main class="main-layout-container">
    <NewCardList v-if="containerState.isDesignMode" ref="newCardList" />

    <a-row
      v-if="currentLayoutConfig.length > 1"
      :class="{ 'row-order-mode': containerState.isDesignMode }"
      :gutter="[24, 24]"
    >
      <a-col
        v-for="card in computedLayout"
        :key="card.id"
        :span="24"
        :md="getAdaptiveSpan(card.width, 'md')"
        :lg="getAdaptiveSpan(card.width, 'lg')"
        :xl="getAdaptiveSpan(card.width, 'xl')"
        :xxl="getAdaptiveSpan(card.width, 'xxl')"
        class="layout-card-col"
        :class="{ 'is-order-mode': containerState.isDesignMode }"
        :data-card-type="card.type"
        :style="{ minHeight: isPhone && card.type === 'Terminal' ? 'auto' : card.height }"
        @mouseenter="() => handleMouseEnter(card.id)"
        @mouseleave="() => handleMouseLeave(card.id)"
      >
        <CardOperator v-if="showCardOperator(card)" :card="card" />
        <LayoutCardComponent
          v-if="card.type != PLACE_HOLDER_CARD"
          :card="card"
          :data-id="card.id"
          :design-mode="containerState.isDesignMode"
          :draggable="containerState.isDesignMode"
          @dragstart="(e: DragEvent) => dragstart(e, card.id)"
          @dragover="(e: DragEvent) => dragover(e, card.id)"
          @dragleave="(e: DragEvent) => dragleave(e, card.id)"
          @dragenter="(e: DragEvent) => dragenter(e, card.id)"
          @drop="(e: DragEvent) => drop(e, card.id)"
        />

        <PlaceHolderCard
          v-else-if="card.type == PLACE_HOLDER_CARD"
          :id="'layout-card-container-' + card.id"
          :design-mode="containerState.isDesignMode"
          :card="card"
          :data-id="card.id"
          :draggable="containerState.isDesignMode"
          @dragstart="(e: DragEvent) => e.preventDefault()"
          @dragover="(e: DragEvent) => e.preventDefault()"
          @dragleave="(e: DragEvent) => newAreaDragleave(e)"
          @dragenter="(e: DragEvent) => newAreaDragenter(e)"
          @drop="(e: DragEvent) => dropToNewArea(e, String(card.followId))"
        />
      </a-col>
    </a-row>

    <div
      v-if="currentLayoutConfig.length <= 1 && currentLayoutConfig.length != 0"
      :class="{ 'main-flex-center': !isPhone && !computedSingleSettings }"
    >
      <a-row :gutter="[0, 0]" :align="computedSingleSettings ? 'top' : ('center' as any)" style="width: 100%">
        <a-col
          :span="24"
          :md="computedSingleSettings ? 24 : getAdaptiveSpan(currentLayoutConfig[0].width, 'md')"
          :lg="computedSingleSettings ? 24 : getAdaptiveSpan(currentLayoutConfig[0].width, 'lg')"
          :xl="computedSingleSettings ? 24 : getAdaptiveSpan(currentLayoutConfig[0].width, 'xl')"
          :xxl="computedSingleSettings ? 24 : getAdaptiveSpan(currentLayoutConfig[0].width, 'xxl')"
          class="layout-card-col transition-all-6"
        >
          <CardOperator v-if="containerState.isDesignMode" :card="currentLayoutConfig[0]" />
          <LayoutCardComponent
            :card="currentLayoutConfig[0]"
            :data-id="currentLayoutConfig[0].id"
            :style="{ minHeight: isPhone && currentLayoutConfig[0].type === 'Terminal' ? 'auto' : currentLayoutConfig[0].height }"
          />
        </a-col>
      </a-row>
    </div>

    <!--
      布局里一张卡片都没有时，原来这个页面什么都不渲染 —— 用户看到的就是纯白屏，
      会以为"点坏了"。这里给出明确说明和"进入编辑模式"的出口。
    -->
    <div v-if="currentLayoutConfig.length === 0" class="layout-empty-state">
      <a-empty :description="t('TXT_CODE_LAYOUT_EMPTY_PAGE')">
        <a-button
          v-if="!containerState.isDesignMode"
          type="primary"
          @click="changeDesignMode(true)"
        >
          {{ t("TXT_CODE_LAYOUT_EMPTY_ACTION") }}
        </a-button>
      </a-empty>
    </div>
  </main>
</template>

<style lang="scss">
@import "../assets/variables.scss";

// Hide the EmptyCard component when mobile device.
@media (max-width: 992px) {
  .layout-card-col[data-card-type="EmptyCard"] {
    display: none;
  }
  .layout-card-col[data-card-type="PLACEHOLDER"] {
    display: none;
  }

  // The terminal card is sized against the viewport on phones (see Terminal.vue),
  // so the desktop min-height must not clamp it back down to 600px.
  .layout-card-col[data-card-type="Terminal"] {
    min-height: 0 !important;
  }

  // The cards stacked under the terminal in the mobile flow should not push it
  // out of view: cap their height instead of letting 200px each stack up.
  .layout-card-col[data-card-type="InstanceBaseInfo"],
  .layout-card-col[data-card-type="InstanceManagerBtns"] {
    min-height: 0 !important;
  }
}
</style>

<style lang="scss" scoped>
@import "../assets/global.scss";

.layout-card-col {
  position: relative;
}
.main-flex-center {
  margin-top: 10vh;
  height: 100%;
  width: 100%;
  text-align: center;
}
.main-layout-container {
  position: relative;
  min-height: 100%;
  margin: auto;
  padding-bottom: 20px;
  opacity: 1;
}

/* The app shell is no longer capped at a fixed width, so keep a small gutter
   instead of letting tables touch the window edge. */
@media (min-width: 993px) {
  .main-layout-container {
    padding-left: clamp(12px, 1.2vw, 24px);
    padding-right: clamp(12px, 1.2vw, 24px);
    box-sizing: border-box;
  }
}

.layout-empty-state {
  display: grid;
  place-items: center;
  min-height: 50vh;
  padding: 24px 16px;
}
</style>

<template>
  <div style="height: 100%" class="between-menus-container">
    <div v-if="$slots.left" class="menus-item-left">
      <slot name="left"></slot>
    </div>
    <div v-if="$slots.center" class="menus-item-center">
      <slot name="center"></slot>
    </div>
    <div
      v-if="$slots.right"
      class="menus-item-right"
      :class="{ 'phone-menus-item-right': $slots.center }"
    >
      <slot name="right"></slot>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.between-menus-container,
.menus-item-center,
.menus-item-left,
.menus-item-right {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  flex: 1;
}

.between-menus-container {
  flex: unset !important;
  justify-content: space-between;
}

.menus-item-center {
  justify-content: center;
  width: 30%;
}
.menus-item-left {
  justify-content: flex-start;
}
.menus-item-right {
  justify-content: flex-end;
}

/*
 * 窄屏：搜索框不再强制独占一整行。
 * 原来 <=585px 时把 center 撑成 width:100%，于是「节点选择 + 创建实例」一行、
 * 「搜索框」又一行，配合顶部栏，首屏能被吃掉三分之一。
 * 现在 center 用可伸缩的最小宽度，右侧按钮不收缩（窄屏下它们已被压成图标按钮），
 * 空间够就一行放下，不够自然换行。
 */
@media (max-width: 585px) {
  .menus-item-center {
    flex: 1 1 150px !important;
    width: auto !important;
    min-width: 0;
  }
  .phone-menus-item-right {
    flex: 0 0 auto;
    justify-content: flex-start !important;
    gap: 8px;
  }
}
</style>

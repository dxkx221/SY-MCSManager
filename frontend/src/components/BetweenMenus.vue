<template>
  <div style="height: 100%" class="between-menus-container">
    <div v-if="$slots.left" class="menus-item-left">
      <slot name="left"></slot>
    </div>
    <div v-if="$slots.center" class="menus-item-center">
      <slot name="center"></slot>
    </div>
    <div v-if="$slots.right" class="menus-item-right">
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
  gap: 8px;
  min-width: 0;
}

.between-menus-container {
  justify-content: space-between;
  column-gap: 16px;
}

.menus-item-center {
  justify-content: center;
  flex: 1 1 240px;
}
.menus-item-left {
  flex: 1 0 auto;
  max-width: 100%;
  justify-content: flex-start;
}
.menus-item-right {
  margin-inline-start: auto;
  justify-content: flex-end;
}

@media (max-width: 585px) {
  .menus-item-center {
    flex-basis: 100%;
  }
  .menus-item-right {
    margin-inline-start: 0;
    justify-content: flex-start;
  }
}
</style>

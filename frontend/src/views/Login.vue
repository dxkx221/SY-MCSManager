<script setup lang="ts">
import type { LayoutCard } from "@/types";
import LoginCard from "@/widgets/LoginCard.vue";
import { useScreen } from "../hooks/useScreen";
import LayoutContainer from "./LayoutContainer.vue";

defineProps<{
  card: LayoutCard;
}>();

const { isPhone } = useScreen();

const skeletonConfigs = [
  { span: 6, rows: 4 },
  { span: 6, rows: 4 },
  { span: 6, rows: 4 },
  { span: 6, rows: 4 },
  { span: 24, rows: 9 },
  { span: 8, rows: 6 },
  { span: 16, rows: 6 },
  { span: 8, rows: 6 },
  { span: 16, rows: 6 }
];
</script>

<template>
  <div v-if="!isPhone">
    <div class="main-layout-container">
      <a-row :gutter="[24, 24]">
        <a-col v-for="(config, index) in skeletonConfigs" :key="index" :span="config.span">
          <CardPanel>
            <template #body>
              <a-skeleton :paragraph="{ rows: config.rows }" />
            </template>
          </CardPanel>
        </a-col>
      </a-row>
    </div>
    <div class="login-page-container">
      <div class="login-page-body">
        <LayoutContainer></LayoutContainer>
      </div>
    </div>
  </div>
  <div v-else class="login-page-mobile">
    <LoginCard></LoginCard>
  </div>
</template>

<style></style>

<style lang="scss">
@keyframes scaleAnimation {
  0% {
    transform: scale(1);
  }
  20% {
    transform: scale(0.9);
    opacity: 1;
  }
  100% {
    transform: scale(1.6);
    opacity: 0;
  }
}

.login-page-container {
  position: fixed;
  left: 0px;
  right: 0px;
  bottom: 0px;
  top: 0px;

  background-color: #29292957;
  backdrop-filter: saturate(120%) blur(10px);
  transition: all 0.8s;
  overflow-y: auto;
  overflow-x: hidden;

  .login-page-body {
    padding: 12px;
    padding-top: 84px;
    max-width: 1260px !important;
    margin: 0 auto;
    height: 100%;
    position: relative;
    .main-flex-center {
      margin-top: 0 !important;
      position: absolute;
      left: 0px;
      right: 0px;
      bottom: 0px;
      top: 0px;
      display: flex;
      justify-content: center;
      align-items: center;
      text-align: left !important;
    }
  }
}

/*
 * 手机端登录页（isPhone = max-width: 992px）。
 * 顶部导航 .app-header-content-for-phone 是 position:relative 的独立 header，
 * 在文档流里正常占位约 48-52px（含 safe-area）；而登录页没有 Breadcrumbs 撑开
 * 间距，卡片会直接贴住导航栏。
 *
 * 之前只给了 20px，实测还是贴得太近——卡片圆角是 16px，20px 的缝在视觉上
 * 等于没有。现在按"间距 ≈ 2 倍圆角"给到 32px 下限，并让卡片在导航栏以下的
 * 剩余空间里垂直居中，这样手机高矮都不会挤在一起。
 *
 * min-height 只用撑高、不会压缩：卡片比剩余空间高时容器跟着长，
 * 所以 flex 居中不会把卡片顶部裁掉。
 */
.login-page-mobile {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: calc(100dvh - 64px - env(safe-area-inset-top));
  padding: 32px 12px calc(32px + env(safe-area-inset-bottom));
}
</style>

<script setup lang="ts">
import BetweenMenus from "@/components/BetweenMenus.vue";
import SearchFilterBar from "@/components/SearchFilterBar.vue";
import { useScreen } from "@/hooks/useScreen";
import { t } from "@/lang/i18n";
import { reportErrorMsg } from "@/tools/validator";
import type { LayoutCard } from "@/types/index";
import { ClusterOutlined, DownOutlined } from "@ant-design/icons-vue";
import { ref } from "vue";
import { useRemoteNode } from "../hooks/useRemoteNode";
import NodeDetailDialog from "./node/NodeDetailDialog.vue";
import NodeItem from "./node/NodeItem.vue";

defineProps<{
  card: LayoutCard;
}>();

const { isPhone } = useScreen();
const nodeDetailDialog = ref<InstanceType<typeof NodeDetailDialog>>();

const {
  operationForm,
  remoteNodes: remotes,
  refreshLoading,
  currentStatus,
  refresh: refreshOverviewInfo
} = useRemoteNode();

/** 节点状态筛选选项：文案带语义（全部状态），值沿用原有的 all/true/false */
const nodeStatusFilterOptions = [
  { label: t("TXT_CODE_FILTER_ANY_STATUS"), value: "all" },
  { label: t("TXT_CODE_823bfe63"), value: true },
  { label: t("TXT_CODE_66ce073e"), value: false }
];

const refresh = async () => {
  try {
    refreshLoading.value = true;
    await refreshOverviewInfo();
  } catch (error: any) {
    reportErrorMsg(error.message);
  } finally {
    refreshLoading.value = false;
  }
};

const handleOpenDetailDialog = async () => {
  nodeDetailDialog.value?.openDialog();
};
</script>

<template>
  <div style="height: 100%" class="container">
    <a-row :gutter="[24, 24]" style="height: 100%">
      <a-col :span="24">
        <BetweenMenus>
          <template v-if="!isPhone" #left>
            <a-typography-title class="mb-0" :level="4">
              <ClusterOutlined />
              {{ card.title }}
            </a-typography-title>
          </template>
          <template #right>
            <a-button type="primary" @click="handleOpenDetailDialog">
              {{ t("TXT_CODE_15a381d5") }}
            </a-button>
            <a-dropdown :trigger="['click']">
              <a-button :loading="refreshLoading">{{ t("NAV_MORE_ACTIONS") }} <DownOutlined /></a-button>
              <template #overlay>
                <a-menu>
                  <a-menu-item key="refresh" :disabled="refreshLoading" @click="refresh">
                    {{ t("TXT_CODE_b76d94e0") }}
                  </a-menu-item>
                  <a-menu-item key="documentation">
                    <a href="https://docs.mcsmanager.com/" target="_blank" rel="noopener">
                      {{ t("TXT_CODE_3a302f23") }}
                    </a>
                  </a-menu-item>
                </a-menu>
              </template>
            </a-dropdown>
          </template>
          <template #center>
            <div class="search-input">
              <SearchFilterBar
                v-model="operationForm.name"
                v-model:filter="currentStatus"
                :filter-options="nodeStatusFilterOptions"
                :filter-label="t('TXT_CODE_759fb403')"
                :placeholder="t('TXT_CODE_461d1a01')"
                @search="operationForm.current = 1"
              />
            </div>
          </template>
        </BetweenMenus>
      </a-col>

      <a-col :span="24">
        <div class="desc">
          <a-typography-text type="secondary">
            {{ t("TXT_CODE_f9a92e38") }}
            <br />
            {{ t("TXT_CODE_a65c65c2") }}
          </a-typography-text>
          <div class="pagination">
            <a-pagination
              :current="operationForm.current"
              :total="operationForm.total"
              :page-size="operationForm.pageSize"
              show-size-changer
              @show-size-change="(current: number, size: number) => (operationForm.pageSize = size)"
              @change="operationForm.current = $event"
            ></a-pagination>
          </div>
        </div>
      </a-col>
      <a-col v-for="item in remotes" :key="item.uuid" :span="24" :lg="12">
        <NodeItem :item="item" />
      </a-col>
    </a-row>
  </div>
  <NodeDetailDialog ref="nodeDetailDialog"></NodeDetailDialog>
</template>

<style lang="scss" scoped>
.search-input {
  width: 100%;
}

.desc {
  display: flex;
  justify-content: space-between;
}

@media (max-width: 992px) {
  :deep(.menus-item-right .ant-btn) {
    min-height: 44px;
  }

  .desc {
    flex-direction: column;
    .pagination {
      margin-top: 10px;
    }
  }
}
</style>

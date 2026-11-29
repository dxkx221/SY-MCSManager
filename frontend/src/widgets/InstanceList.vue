<script setup lang="ts">
import { ALL_DAEMON_MODE } from "@/config/const";
import { t } from "@/lang/i18n";
import type { LayoutCard } from "@/types/index";
import {
  AppstoreOutlined,
  CloseOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  DownOutlined,
  FormOutlined,
  FrownOutlined,
  InfoCircleOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RedoOutlined,
  SearchOutlined,
  WarningOutlined,
  FieldTimeOutlined
} from "@ant-design/icons-vue";
import { computed, h, onMounted, ref } from "vue";

import BetweenMenus from "@/components/BetweenMenus.vue";
import SearchFilterBar from "@/components/SearchFilterBar.vue";
import { router } from "@/config/router";
import { useInstanceTagSearch, useInstanceTagTips } from "@/hooks/useInstanceTag";
import { useScreen } from "@/hooks/useScreen";
import { remoteInstances, remoteInstancesGlobal, remoteNodeList } from "@/services/apis";
import {
  batchDelete,
  batchExtendExpire,
  batchKill,
  batchRestart,
  batchStart,
  batchStop,
  getInstanceInfo
} from "@/services/apis/instance";
import { reportErrorMsg } from "@/tools/validator";
import type { AntColumnsType } from "@/types/ant";
import { INSTANCE_STATUS } from "@/types/const";
import { Modal, notification } from "ant-design-vue";
import type { InstanceMoreDetail } from "../hooks/useInstance";
import { useInstanceMoreDetail } from "../hooks/useInstance";
import { computeNodeName } from "../tools/nodes";
import type { NodeStatus } from "../types/index";
import InstanceLine from "./instance/InstanceLine.vue";
import Shortcut from "./instance/Shortcut.vue";
import throttle from "lodash/throttle";

defineProps<{
  card: LayoutCard;
}>();

const { isPhone } = useScreen();
const operationForm = ref({
  instanceName: "",
  currentPage: 1,
  pageSize: 20,
  status: ""
});

const currentRemoteNode = ref<NodeStatus>();
const isGlobalDaemonMode = computed(() => currentRemoteNode.value?.uuid === ALL_DAEMON_MODE);

const { execute: getNodes, state: nodes, isLoading: loadingNodes } = remoteNodeList();
const { execute: getInstances, state: instances, isLoading: loadingInstance } = remoteInstances();
const isGlobalLoading = ref(true);
const { updateTagTips, tagTips } = useInstanceTagTips();
const {
  tags: selectedTags,
  setRefreshFn,
  selectTag,
  removeTag,
  isTagSelected,
  clearTags
} = useInstanceTagSearch();

const isLoading = computed(
  () => loadingNodes.value || loadingInstance.value || isGlobalLoading.value
);

const lastGoodInstances = ref<any>(null);
const loadFailed = ref(false);

const instancesMoreInfo = computed(() => {
  const newInstances: InstanceMoreDetail[] = [];
  const source = instances.value ?? lastGoodInstances.value;
  for (const instance of source?.data || []) {
    const instanceMoreInfo = useInstanceMoreDetail(instance);
    newInstances.push(instanceMoreInfo);
  }
  return newInstances || [];
});

const initNodes = async () => {
  await getNodes();
  nodes?.value?.sort((a, b) => (a.available === b.available ? 0 : a.available ? -1 : 1));
  if (nodes.value?.length === 0) {
    return reportErrorMsg(t("TXT_CODE_e3d96a26"));
  }
  if (localStorage.getItem("pageSelectedRemote")) {
    currentRemoteNode.value = JSON.parse(localStorage.pageSelectedRemote);
    if (isGlobalDaemonMode.value) return;
    if (!nodes.value?.some((item) => item.uuid === currentRemoteNode.value?.uuid)) {
      currentRemoteNode.value = undefined;
    }
  } else {
    currentRemoteNode.value = nodes.value?.[0];
  }
};

const tableTreeData = ref<any[]>([]);

let retryTimer: any = null;
let retryCount = 0;
const markLoadFailed = () => {
  loadFailed.value = true;
  if (retryTimer || retryCount >= 3) return;
  const delay = [5000, 10000, 20000][retryCount] ?? 20000;
  retryCount += 1;
  retryTimer = setTimeout(async () => {
    retryTimer = null;
    await initInstancesData();
  }, delay);
};

const initInstancesData = async (resetPage?: boolean, daemonId?: string, instanceId?: string) => {
  try {
    selectedInstance.value = [];
    if (resetPage) operationForm.value.currentPage = 1;
    if (!currentRemoteNode.value) await initNodes();

    if (!isGlobalDaemonMode.value) {
      await getInstances({
        params: {
          page: operationForm.value.currentPage,
          page_size: operationForm.value.pageSize,
          status: operationForm.value.status,
          instance_name: operationForm.value.instanceName.trim(),
          tag: JSON.stringify(selectedTags.value),
          daemonId: currentRemoteNode.value?.uuid ?? ""
        }
      });
      if (instances.value?.data) {
        lastGoodInstances.value = instances.value;
        loadFailed.value = false;
        retryCount = 0;
      } else {
        markLoadFailed();
      }
      updateTagTips(instances.value?.allTags || lastGoodInstances.value?.allTags || []);
      return;
    }

    updateTagTips([]);
    isGlobalLoading.value = true;
    if (daemonId && instanceId) {
      const { execute: getInfo, state: info } = getInstanceInfo();
      await getInfo({ params: { uuid: instanceId, daemonId } });
      if (!info.value) return;

      const targetNodeIndex = tableTreeData.value.findIndex((n) => n.key === daemonId);
      if (targetNodeIndex === -1) return;

      const targetChildIndex = tableTreeData.value[targetNodeIndex].children.findIndex(
        (c: any) => c.key === instanceId
      );
      if (targetChildIndex === -1) return;

      const d = useInstanceMoreDetail(info.value);
      tableTreeData.value[targetNodeIndex].children[targetChildIndex].inst = d;
      tableTreeData.value[targetNodeIndex].children[targetChildIndex].name =
        d.config?.nickname || d.instanceUuid;
      return;
    }

    const { execute: getGlobalInstances, state: globalInstances } = remoteInstancesGlobal();
    await getGlobalInstances({
      params: {
        page: 1,
        page_size: 10,
        status: operationForm.value.status,
        instance_name: operationForm.value.instanceName.trim()
      }
    });

    if (globalInstances.value) {
      const newTreeData = [];

      if (!nodes.value) return;
      for (const node of nodes.value) {
        const nodesDataMap = globalInstances.value;
        const item = nodesDataMap[node.uuid];

        let children: any[] = [];
        let nodeMaxPage = 1;
        let nodeCurrentPage = 1;
        if (item) {
          nodeMaxPage = item.maxPage || 1;
          nodeCurrentPage = item.page || 1;
          if (!item.instances) continue;

          children = item.instances.map((inst) => {
            const d = useInstanceMoreDetail(inst);
            return {
              daemonId: node.uuid,
              key: d.instanceUuid,
              name: d.config?.nickname || d.instanceUuid,
              inst: d
            };
          });

          if (nodeCurrentPage < nodeMaxPage) {
            children.push({
              isLoadMore: true,
              daemonId: node.uuid,
              key: `${node.uuid}-load-more`
            });
          }
        }

        newTreeData.push({
          key: node.uuid,
          name: computeNodeName(node.ip, node.available, node.remarks),
          node: node,
          maxPage: nodeMaxPage,
          nodeCurrentPage: nodeCurrentPage,
          children
        });
      }

      tableTreeData.value = newTreeData;
    }
  } catch (err) {
    markLoadFailed();
    return reportErrorMsg(t("TXT_CODE_e109c091"));
  } finally {
    isGlobalLoading.value = false;
  }
};

const loadMoreInstances = async (daemonId: string) => {
  const targetNodeIndex = tableTreeData.value.findIndex((n) => n.key === daemonId);
  if (targetNodeIndex === -1) return;
  const nodeData = tableTreeData.value[targetNodeIndex];

  const nextPage = (nodeData.nodeCurrentPage || 1) + 1;
  const { execute: getInstances, state: instances } = remoteInstances();
  await getInstances({
    params: {
      page: nextPage,
      page_size: 10,
      status: operationForm.value.status,
      instance_name: operationForm.value.instanceName.trim(),
      tag: JSON.stringify(selectedTags.value),
      daemonId: daemonId
    }
  });

  if (!instances.value) return;
  const newChildren = instances.value.data.map((inst) => {
    const d = useInstanceMoreDetail(inst);
    return {
      daemonId: daemonId,
      key: d.instanceUuid,
      name: d.config?.nickname || d.instanceUuid,
      inst: d
    };
  });

  nodeData.children = nodeData.children.filter((c: any) => !c.isLoadMore);
  nodeData.children.push(...newChildren);

  nodeData.nodeCurrentPage = nextPage;
  nodeData.maxPage = instances.value.maxPage;

  if (nodeData.nodeCurrentPage < nodeData.maxPage) {
    nodeData.children.push({
      isLoadMore: true,
      daemonId: daemonId,
      key: `${daemonId}-load-more`
    });
  }
};

/** 状态下拉选项：值沿用后端期望的字符串键，"全部"单独一条并带上语义文案 */
const statusFilterOptions = computed(() => [
  { label: t("TXT_CODE_FILTER_ANY_STATUS"), value: "" },
  ...Object.keys(INSTANCE_STATUS).map((key) => ({
    label: String(INSTANCE_STATUS[Number(key) as keyof typeof INSTANCE_STATUS]),
    value: key
  }))
]);

const handleQueryInstance = throttle(async () => {
  selectedInstance.value = [];
  await initInstancesData();
}, 600);

const toAppDetailPage = (daemonId: string, instanceId: string) => {
  router.push({
    path: `/instances/terminal`,
    query: {
      daemonId,
      instanceId
    }
  });
};

const handleChangeNode = async (item: NodeStatus) => {
  try {
    currentRemoteNode.value = item;
    clearTags();
    selectedInstance.value = [];
    await initInstancesData(true);
    localStorage.setItem("pageSelectedRemote", JSON.stringify(item));
  } catch (err: any) {
    console.error(err.message);
  }
};

const toCreateAppPage = () => {
  router.push({
    path: "/market",
    query: {
      daemonId: currentRemoteNode.value?.uuid
    }
  });
};

const toMarketPage = () => {
  router.push({
    path: "/market",
    query: {
      daemonId: currentRemoteNode.value?.uuid
    }
  });
};

const toNodesPage = () => {
  router.push({
    path: "/node"
  });
};

/**
 * 空状态里的"重置筛选条件"动作。
 * 列表为空有两种完全不同的原因：真的没有实例，或者搜索/节点筛选把结果过滤空了。
 * 后者如果只显示"无内容"，用户往往以为是加载失败；给一个一键清空搜索的按钮更直接。
 */
const clearInstanceFilters = async () => {
  operationForm.value.instanceName = "";
  operationForm.value.status = "";
  await initInstancesData(true);
};

const isFilteringInstances = computed(
  () => !!operationForm.value.instanceName?.trim() || !!operationForm.value.status
);

const multipleMode = ref(false);
const selectedInstance = ref<InstanceMoreDetail[]>([]);

const allInstanceTableColumns: AntColumnsType[] = [
  { title: t("TXT_CODE_f70badb9"), dataIndex: "name", key: "name", width: 250, align: "left" },
  {
    title: t("TXT_CODE_759fb403"),
    dataIndex: "status",
    key: "status",
    width: 100,
    align: "center"
  },
  {
    title: t("TXT_CODE_67d68dd1"),
    dataIndex: "type",
    key: "type",
    width: 160,
    align: "center"
  },
  {
    title: t("TXT_CODE_e06fdab0"),
    dataIndex: "lastDatetime",
    key: "lastDatetime",
    width: 160,
    align: "center"
  },
  { title: t("TXT_CODE_b283e720"), dataIndex: "resources", key: "resources", align: "left" },
  {
    title: t("TXT_CODE_7e9727bd"),
    dataIndex: "players",
    key: "players",
    width: 100,
    align: "left"
  },
  {
    title: t("TXT_CODE_fe731dfc"),
    dataIndex: "actions",
    key: "actions",
    width: 200,
    align: "right"
  }
];

/**
 * 手机上把 6 列全塞进一张表，每列只剩几十像素，只能靠横向滚动，操作很难点。
 * 窄屏只保留 名称 / 状态 / 资源 / 操作；其余列在桌面端照常显示。
 */
const instanceTableColumns = computed<AntColumnsType[]>(() => {
  if (!isPhone.value) return allInstanceTableColumns;
  const keep = ["name", "status", "resources", "actions"];
  return allInstanceTableColumns.filter((c) => keep.includes(String((c as any).key)));
});

const findInstance = (item: InstanceMoreDetail) => {
  return selectedInstance.value.find((i) => i.instanceUuid === item.instanceUuid);
};

const selectInstance = (item: InstanceMoreDetail) => {
  if (findInstance(item)) {
    selectedInstance.value.splice(selectedInstance.value.indexOf(item), 1);
  } else {
    selectedInstance.value.push(item);
  }
};

const handleSelectInstance = (item: InstanceMoreDetail) => {
  if (multipleMode.value) {
    selectInstance(item);
  } else {
    toAppDetailPage(currentRemoteNode.value?.uuid || "", item.instanceUuid);
  }
};

const selectAllInstances = () => {
  selectedInstance.value = [];

  if (isGlobalDaemonMode.value) {
    for (const node of tableTreeData.value) {
      if (!node.children) continue;
      for (const child of node.children) {
        if (findInstance(child.inst)) continue;
        selectedInstance.value.push(child.inst);
      }
    }
  } else {
    for (const item of instancesMoreInfo.value) {
      if (findInstance(item)) continue;
      selectedInstance.value.push(item);
    }
  }
};

const exitMultipleMode = () => {
  multipleMode.value = false;
  selectedInstance.value = [];
};

const instanceOperations = [
  {
    title: t("TXT_CODE_57245e94"),
    icon: PlayCircleOutlined,
    click: () => batchOperation("start")
  },
  {
    title: t("TXT_CODE_b1dedda3"),
    icon: PauseCircleOutlined,
    click: () => batchOperation("stop")
  },
  {
    title: t("TXT_CODE_47dcfa5"),
    icon: RedoOutlined,
    click: () => batchOperation("restart")
  },
  {
    title: t("TXT_CODE_7b67813a"),
    icon: CloseOutlined,
    click: () => {
      batchOperation("kill");
    }
  },
  {
    title: t("TXT_CODE_ecbd7449"),
    icon: DeleteOutlined,
    click: () => batchDeleteInstance(false)
  },
  {
    title: "延长到期时长",
    icon: FieldTimeOutlined,
    click: () => batchExtendExpireInstance()
  },
  {
    title: t("TXT_CODE_9ef27367"),
    icon: WarningOutlined,
    click: () => batchDeleteInstance(true)
  }
];

const batchOperation = async (actName: "start" | "stop" | "kill" | "restart") => {
  if (selectedInstance.value.length === 0) return reportErrorMsg(t("TXT_CODE_a0a77be5"));
  const operationMap = {
    start: async () => exec(batchStart().execute, t("TXT_CODE_2b5fd76e")),
    stop: async () => exec(batchStop().execute, t("TXT_CODE_4822a21")),
    kill: async () => exec(batchKill().execute, t("TXT_CODE_effefaab")),
    restart: async () => exec(batchRestart().execute, t("TXT_CODE_effefaab"))
  };

  const exec = async (fn: Function, msg: string) => {
    try {
      const state = await fn({
        data: selectedInstance.value.map((item) => ({
          instanceUuid: item.instanceUuid,
          daemonId: currentRemoteNode.value?.uuid ?? ""
        }))
      });
      if (state.value) {
        notification.success({
          message: msg,
          description: t("TXT_CODE_1514d08f")
        });
        exitMultipleMode();
        await initInstancesData();
      }
    } catch (err: any) {
      console.error(err);
      reportErrorMsg(err.message);
    }
  };

  operationMap[actName]();
};

const batchExtendExpireInstance = async () => {
  if (selectedInstance.value.length === 0) return reportErrorMsg(t("TXT_CODE_a0a77be5"));
  const daysInput = ref<number>(30);
  const confirmExtendModal = Modal.confirm({
    title: "批量延长到期时长",
    icon: h(FieldTimeOutlined),
    content: () =>
      h("div", {}, [
        h("p", {}, `将为已选 ${selectedInstance.value.length} 个实例延长到期时间。`),
        h("p", { style: "margin: 8px 0 6px; color: #666;" }, "请输入要延长的天数："),
        h("input", {
          type: "number",
          min: 1,
          step: 1,
          value: daysInput.value,
          style:
            "width: 100%; height: 34px; padding: 4px 11px; border: 1px solid #d9d9d9; border-radius: 6px; outline: none;",
          onInput: (event: Event) => {
            daysInput.value = Number((event.target as HTMLInputElement).value);
          }
        }),
        h(
          "p",
          { style: "margin-top: 8px; color: #888; font-size: 12px;" },
          "说明：未设置到期时间或已过期的实例，将从当前时间开始计算。"
        )
      ]),
    okText: "确认延长",
    async onOk() {
      const days = Number(daysInput.value);
      if (!Number.isFinite(days) || days <= 0) {
        reportErrorMsg("请输入大于 0 的天数");
        return Promise.reject(new Error("invalid days"));
      }
      try {
        const { execute, state } = batchExtendExpire();
        await execute({
          data: {
            days: Math.floor(days),
            instances: selectedInstance.value.map((item) => ({
              instanceUuid: item.instanceUuid,
              daemonId: currentRemoteNode.value?.uuid ?? ""
            }))
          }
        });
        if (state.value) {
          confirmExtendModal.destroy();
          notification.success({
            message: "到期时长已延长",
            description: `已为 ${selectedInstance.value.length} 个实例延长 ${Math.floor(days)} 天`
          });
          exitMultipleMode();
          await initInstancesData();
        }
      } catch (err: any) {
        console.error(err);
        reportErrorMsg(err.message);
        return Promise.reject(err);
      }
    },
    onCancel() {}
  });
};

const batchDeleteInstance = async (deleteFile: boolean) => {
  if (selectedInstance.value.length === 0) return reportErrorMsg(t("TXT_CODE_a0a77be5"));
  const { execute, state } = batchDelete();
  const uuids: string[] = [];
  const paths: string[] = [];
  for (const i of selectedInstance.value) {
    uuids.push(i.instanceUuid);
    if (i.config?.cwd) {
      paths.push(i.config.cwd);
    }
  }
  const confirmDeleteInstanceModal = Modal.confirm({
    title: t("TXT_CODE_2a3b0c17"),
    icon: h(InfoCircleOutlined),
    content: () =>
      h("div", {}, [
        h("p", {}, deleteFile ? t("TXT_CODE_18d2f8ae") : t("TXT_CODE_ac01315a")),
        paths.length > 1
          ? null
          : h("p", { style: "margin-top: 8px; color: #666;" }, [
              t("TXT_CODE_91d70059"),
              h("br"),
              paths.join()
            ])
      ]),
    okText: t("TXT_CODE_d507abff"),
    async onOk() {
      try {
        await execute({
          params: {
            daemonId: currentRemoteNode.value?.uuid ?? ""
          },
          data: {
            uuids: uuids,
            deleteFile: deleteFile
          }
        });
        if (state.value) {
          confirmDeleteInstanceModal.destroy();
          exitMultipleMode();
          notification.success({
            message: t("TXT_CODE_c3c06801"),
            description: t("TXT_CODE_50075e02")
          });
          await initInstancesData(true);
        }
      } catch (err: any) {
        console.error(err);
        reportErrorMsg(err.message);
      }
    },
    onCancel() {}
  });
};

const globalNode = {
  uuid: ALL_DAEMON_MODE,
  ip: "",
  port: 0,
  available: true,
  remarks: ""
};

onMounted(async () => {
  await initInstancesData();
  setRefreshFn(initInstancesData);
});
</script>

<template>
  <div style="min-height: 100%" class="container instance-list-page">
    <a-row :gutter="[24, 24]" style="min-height: 100%">
      <a-col :span="24">
        <BetweenMenus>
          <template v-if="!isPhone" #left>
            <a-typography-title class="mb-0" :level="4">
              <AppstoreOutlined />
              {{ card.title }}
            </a-typography-title>
          </template>
          <template #right>
            <a-dropdown :trigger="['click']">
              <template #overlay>
                <a-menu>
                  <a-menu-item :key="ALL_DAEMON_MODE" @click="handleChangeNode(globalNode)">
                    <AppstoreOutlined />
                    {{ t("TXT_CODE_a60a421a") }}
                  </a-menu-item>
                  <a-menu-divider />
                  <a-menu-item
                    v-for="item in nodes"
                    :key="item.uuid"
                    :disabled="!item.available"
                    @click="handleChangeNode(item)"
                  >
                    <DatabaseOutlined v-if="item.available" />
                    <FrownOutlined v-else />
                    {{ computeNodeName(item.ip, item.available, item.remarks) }}
                  </a-menu-item>
                  <a-menu-divider />
                  <a-menu-item key="toNodesPage" @click="toNodesPage()">
                    <FormOutlined />
                    {{ t("TXT_CODE_28e53fed") }}
                  </a-menu-item>
                </a-menu>
              </template>
              <a-button
                class="node-select-btn"
                :aria-label="
                  isGlobalDaemonMode
                    ? t('TXT_CODE_a60a421a')
                    : computeNodeName(
                        currentRemoteNode?.ip || '',
                        currentRemoteNode?.available || true,
                        currentRemoteNode?.remarks
                      )
                "
                style="max-width: 200px; min-width: 180px; overflow: hidden"
              >
                <DatabaseOutlined class="node-select-icon" />
                <a-typography-text
                  class="node-select-label"
                  style="max-width: 145px"
                  :ellipsis="{ ellipsis: true }"
                  :content="
                    isGlobalDaemonMode
                      ? t('TXT_CODE_a60a421a')
                      : computeNodeName(
                          currentRemoteNode?.ip || '',
                          currentRemoteNode?.available || true,
                          currentRemoteNode?.remarks
                        )
                  "
                />
                <DownOutlined />
              </a-button>
            </a-dropdown>
            <a-button
              class="create-instance-btn"
              type="primary"
              :disabled="!currentRemoteNode?.available"
              :aria-label="t('TXT_CODE_53408064')"
              @click="toCreateAppPage"
            >
              <PlusOutlined />
              <span class="btn-label">{{ t("TXT_CODE_53408064") }}</span>
            </a-button>
          </template>
          <template #center>
            <div class="search-input">
              <SearchFilterBar
                v-model="operationForm.instanceName"
                v-model:filter="operationForm.status"
                :filter-options="statusFilterOptions"
                :filter-label="t('TXT_CODE_759fb403')"
                :placeholder="t('TXT_CODE_ce132192')"
                @search="handleQueryInstance"
              />
            </div>
          </template>
        </BetweenMenus>
      </a-col>
      <a-col :span="24">
        <BetweenMenus>
          <template v-if="instances || isGlobalDaemonMode" #left>
            <div v-if="multipleMode && !isGlobalDaemonMode" class="instance-list-actions">
              <a-button @click="exitMultipleMode">
                {{ t("TXT_CODE_5366af54") }}
              </a-button>

              <a-button
                v-if="instancesMoreInfo.length === selectedInstance.length"
                @click="selectedInstance = []"
              >
                {{ t("TXT_CODE_df87c46d") }}
              </a-button>
              <a-button v-else @click="selectAllInstances">
                {{ t("TXT_CODE_f466d7a") }}
              </a-button>
              <a-dropdown :trigger="['click']">
                <template #overlay>
                  <a-menu>
                    <a-menu-item
                      v-for="item in instanceOperations"
                      :key="item.title"
                      @click="item.click"
                    >
                      <component :is="item.icon" />
                      {{ item.title }}
                    </a-menu-item>
                  </a-menu>
                </template>
                <a-button type="primary">
                  {{ t("TXT_CODE_8fd8bfd3") }}
                  <DownOutlined />
                </a-button>
              </a-dropdown>
            </div>
            <a-button v-else-if="isGlobalDaemonMode" class="instance-list-utility" @click="handleQueryInstance">
               {{ t("TXT_CODE_b76d94e0") }}
             </a-button>
             <a-dropdown v-else :trigger="['click']">
               <a-button class="instance-list-utility">
                 {{ t("NAV_MORE_ACTIONS") }}
                 <DownOutlined />
               </a-button>
               <template #overlay>
                 <a-menu>
                   <a-menu-item key="refresh" @click="handleQueryInstance">
                     {{ t("TXT_CODE_b76d94e0") }}
                   </a-menu-item>
                   <a-menu-item key="batch" @click="multipleMode = true">
                     {{ t("TXT_CODE_5cb656b9") }}
                   </a-menu-item>
                 </a-menu>
               </template>
             </a-dropdown>
          </template>
          <template v-if="multipleMode && !isGlobalDaemonMode" #center>
            <a-typography-text>
              {{ t("TXT_CODE_432cbc38") }}{{ selectedInstance?.length || 0 }}
              {{ t("TXT_CODE_5cd3b4bd") }}
            </a-typography-text>
          </template>
          <template v-if="instances && !isGlobalDaemonMode" #right>
            <div class="instance-pagination">
              <a-pagination
                v-model:current="operationForm.currentPage"
                v-model:pageSize="operationForm.pageSize"
                :total="(instances?.maxPage || 0) * operationForm.pageSize"
                :simple="isPhone"
                :size="isPhone ? 'small' : 'default'"
                :show-size-changer="!isPhone"
                @change="initInstancesData()"
              />
            </div>
          </template>
        </BetweenMenus>
      </a-col>
      <a-col :span="24">
        <div v-if="tagTips && tagTips?.length > 0" class="instances-tag-container">
          <a-tag
            v-if="selectedTags.length > 0"
            color="red"
            class="group-name-tag"
            @click="clearTags"
          >
            {{ t("TXT_CODE_7333c7f7") }}
          </a-tag>
          <a-tag
            v-for="item in tagTips"
            :key="item"
            class="group-name-tag"
            :class="{ 'group-name-tag-active': isTagSelected(item) }"
            @click="isTagSelected(item) ? removeTag(item) : selectTag(item)"
          >
            {{ item }}
          </a-tag>
        </div>
      </a-col>
      <a-col v-if="isLoading" :span="24">
        <div class="instance-card-grid">
          <div v-for="n in 6" :key="n" class="instance-skeleton-card">
            <div class="sk-bar sk-title" />
            <div class="sk-bar sk-tag" />
            <div class="sk-bar sk-line" style="width: 82%" />
            <div class="sk-bar sk-line" style="width: 64%" />
            <div class="sk-bar sk-line" style="width: 74%" />
          </div>
        </div>
      </a-col>

      <a-col v-if="loadFailed && instancesMoreInfo?.length > 0" :span="24">
        <a-alert type="warning" show-icon :message="t('TXT_CODE_INSTANCE_LIST_STALE')" />
      </a-col>

      <a-col v-else-if="!isGlobalDaemonMode && instancesMoreInfo?.length > 0" :span="24">
        <fade-up-animation>
          <div class="instance-card-grid">
            <Shortcut
              v-for="item in instancesMoreInfo"
              :key="item.instanceUuid"
              class="instance-card"
              :class="{ selected: multipleMode && findInstance(item) }"
              :card="card"
              :target-instance-info="item"
              :target-daemon-id="currentRemoteNode?.uuid"
              @click="handleSelectInstance(item)"
              @refresh-list="initInstancesData()"
            />
          </div>
        </fade-up-animation>
      </a-col>

      <a-col v-else-if="isGlobalDaemonMode" :span="24">
        <fade-up-animation>
          <a-table
            :data-source="tableTreeData"
            :columns="instanceTableColumns"
            :pagination="false"
            :loading="isLoading"
            size="small"
            row-key="key"
            :default-expand-all-rows="true"
            :scroll="{ x: 'max-content' }"
          >
            <!--
              全局节点模式下列表为空时，旧版只会显示 Ant 的默认“暂无数据”，
              既没有图标也没有下一步动作；而非全局分支却有一份带按钮的完整空态。
              这里把两者统一：区分“真的没有实例”和“被搜索/筛选过滤空”两种情况。
            -->
            <template #emptyText>
              <div class="instance-empty-state">
                <FrownOutlined class="instance-empty-icon" />
                <div class="instance-empty-title">
                  {{
                    isFilteringInstances
                      ? t("TXT_CODE_NO_SEARCH_RESULT")
                      : t("TXT_CODE_5415f009")
                  }}
                </div>
                <a-button
                  v-if="isFilteringInstances"
                  class="mt-12"
                  @click="clearInstanceFilters"
                >
                  {{ t("TXT_CODE_880fedf7") }}
                </a-button>
                <a-button v-else class="mt-12" type="primary" @click="toMarketPage">
                  {{ t("TXT_CODE_871cb8bc") }}
                </a-button>
              </div>
            </template>

            <template #headerCell="{ column }">
              <div v-if="column.key === 'name'" style="margin-left: 25px">
                {{ column.title }}
              </div>
              <div v-else-if="column.key === 'actions'" style="padding-right: 10px">
                {{ column.title }}
              </div>
              <div v-else>
                {{ column.title }}
              </div>
            </template>

            <template #bodyCell="{ column, record }">
              <template v-if="record.isLoadMore">
                <div
                  v-if="column.key === 'name'"
                  style="text-align: center; cursor: pointer; color: var(--color-blue-6)"
                  @click="loadMoreInstances(record.daemonId)"
                >
                  {{ t("TXT_CODE_101ef36f") }}
                </div>
              </template>
              <InstanceLine
                v-else
                :column="column"
                :record="record"
                :target-instance-info="record.inst"
                :target-daemon-id="record.daemonId"
                @refresh-list="
                  (daemonId: string, instanceId: string) =>
                    initInstancesData(false, daemonId, instanceId)
                "
              ></InstanceLine>
            </template>
          </a-table>
        </fade-up-animation>
      </a-col>

      <a-col
        v-else-if="instancesMoreInfo?.length === 0"
        :span="24"
        class="flex align-center justify-center h-100 w-100 flex-col"
        style="position: relative"
      >
        <div>
          <Empty :description="t('TXT_CODE_5415f009')" />
        </div>
        <div class="mt-20">
          <a-button type="primary" @click="toMarketPage">
            {{ t("TXT_CODE_871cb8bc") }}
          </a-button>
        </div>
      </a-col>
    </a-row>
  </div>
</template>

<style lang="scss" scoped>
.search-input {
  transition: all 0.6s;
  text-align: center;
  width: 80%;
}

@media (max-width: 992px) {
  .search-input {
    transition: all 0.4s;
    text-align: center;
    width: 100% !important;
  }
}

.search-input:hover {
  width: 100%;
}

/*
 * 手机端工具栏瘦身。
 * 原来「节点下拉(min-width:180px) + 创建实例」在 360~390px 屏上会把搜索框挤到下一行，
 * 叠加顶部栏、面包屑后，首屏能剩给实例列表的高度非常有限。
 * 窄屏把两个按钮收成纯图标（保留 aria-label / title，功能不变），
 * 一行就能放下按钮 + 搜索框。
 */
@media (max-width: 640px) {
  /*
   * 分页在手机上单独占一行并居中。
   * 之前它和「批量操作 / 刷新」挤在同一个 flex 换行容器里，分页器宽度固定，
   * 结果按钮竖向堆叠、页码散落在半空，看着很乱。
   */
  .instance-pagination {
    display: flex;
    justify-content: center;
    width: 100%;
  }

  .node-select-btn {
    min-width: 0 !important;
    max-width: none !important;
    padding-inline: 10px;
  }

  .node-select-btn .node-select-label {
    display: none;
  }

  .create-instance-btn {
    padding-inline: 12px;
  }

  .create-instance-btn .btn-label {
    display: none;
  }
}

/* 实例列表空状态：图标 + 一句话 + 一个明确的下一步动作 */
.instance-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 32px 16px;
  text-align: center;

  .instance-empty-icon {
    font-size: 40px;
    margin-bottom: 12px;
    color: var(--color-gray-6);
    opacity: 0.7;
  }

  .instance-empty-title {
    font-size: 14px;
    line-height: 1.6;
    color: var(--color-gray-8);
  }
}

.instances-tag-container {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  margin-right: -4px;
  margin-left: -4px;
  max-height: 114px;
  overflow-y: auto;

  .group-name-tag {
    background-color: var(--color-gray-4);
    margin: 4px;
    padding: 4px 8px;
    cursor: pointer;
    transition: all 0.3s;
    &:hover {
      border-color: var(--color-gray-8);
    }
  }

  .group-name-tag-active {
    background-color: var(--color-green-1) !important;
    border-color: var(--color-green-3);
    color: var(--color-green-7);
  }
}

.instance-card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
  gap: clamp(12px, 1.4vw, 18px);
  align-items: stretch;
}

.instance-card-grid > .instance-card {
  min-width: 0;
  height: 100%;
}

/* 列表加载中的骨架卡片：占住位置，避免出现一片空白 */
.instance-skeleton-card {
  min-width: 0;
  min-height: 170px;
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid var(--color-gray-4);
  background: var(--color-gray-1);
  opacity: 0.85;
}

.sk-bar {
  display: block;
  border-radius: 6px;
  background: linear-gradient(
    90deg,
    rgba(120, 140, 155, 0.1),
    rgba(120, 140, 155, 0.24),
    rgba(120, 140, 155, 0.1)
  );
  background-size: 200% 100%;
  animation: sk-shimmer 1.1s ease-in-out infinite;
}

.sk-title {
  width: 108px;
  height: 14px;
  margin-bottom: 16px;
}
.sk-tag {
  width: 58px;
  height: 20px;
  margin-bottom: 12px;
}
.sk-line {
  height: 12px;
  margin-bottom: 10px;
}

@keyframes sk-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

:deep(.between-menus-container) {
  min-width: 0;
}

:deep(.menus-item-left),
:deep(.menus-item-center),
:deep(.menus-item-right) {
  min-width: 0;
}

@media (min-width: 1500px) {
  .instance-card-grid {
    grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  }
}

@media (max-width: 1180px) {
  :deep(.menus-item-center) {
    order: 3;
    width: 100%;
    flex-basis: 100%;
  }

  :deep(.menus-item-right) {
    justify-content: flex-start;
  }
}

.instance-list-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

@media (max-width: 992px) {
  .instance-list-actions :deep(.ant-btn),
  .instance-list-utility,
  .node-select-btn,
  .create-instance-btn {
    min-height: 44px;
  }
}

@media (max-width: 640px) {
  .instance-card-grid {
    grid-template-columns: 1fr;
  }
}
</style>

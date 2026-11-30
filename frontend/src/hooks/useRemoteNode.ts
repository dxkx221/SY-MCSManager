import { useOverviewInfo } from "@/hooks/useOverviewInfo";
import {
  addNode as addNodeApi,
  connectNode,
  deleteNode as deleteNodeApi,
  editNode as editNodeApi
} from "@/services/apis";
import { computed, getCurrentInstance, ref, watch } from "vue";

export interface RemoteNodeDetail {
  ip: string;
  port: number;
  prefix: string;
  remarks: string;
  apiKey?: string;
  language: string;
  uploadSpeedRate: number;
  downloadSpeedRate: number;
  portRangeStart: number;
  portRangeEnd: number;
  portAssignInterval: number;
  enableSoftShutdown: boolean;
  softShutdownSkipDocker: boolean;
  softShutdownWaitSeconds: number;
}

export function useRemoteNode() {
  const operationForm = ref({
    name: "",
    current: 1,
    pageSize: 8,
    total: 0
  });
  const currentStatus = ref<"all" | boolean>("all");
  const { state, refresh } = useOverviewInfo();
  const refreshLoading = ref(false);

  const filteredNodes = computed(() => {
    const nodes = state.value?.remote ?? [];
    const name = operationForm.value.name.toLowerCase();
    const status = currentStatus.value;
    if (status === "all" && !name) return nodes;

    return nodes.filter(
      (node) =>
        (status === "all" || node.available === status) &&
        (!name || node.remarks.toLowerCase().includes(name))
    );
  });

  if (getCurrentInstance()) {
    watch(
      [
        () => filteredNodes.value.length,
        () => operationForm.value.pageSize,
        () => operationForm.value.current
      ],
      ([total, pageSize, current]) => {
        operationForm.value.total = total;
        const lastPage = Math.max(1, Math.ceil(total / pageSize));
        operationForm.value.current = Math.min(current, lastPage);
      },
      { immediate: true }
    );
  }

  const remoteNodes = computed(() => {
    const { current, pageSize } = operationForm.value;
    const startIndex = (current - 1) * pageSize;
    return filteredNodes.value.slice(startIndex, startIndex + pageSize);
  });

  const addNode = async (data: any) => {
    await addNodeApi().execute({
      data
    });
    await refresh(true);
  };

  const deleteNode = async (uuid: string) => {
    await deleteNodeApi().execute({
      params: {
        uuid
      }
    });
    await refresh(true);
  };

  const updateNode = async (uuid: string, data: any) => {
    const { execute } = editNodeApi();
    const { execute: tryConnectNode } = connectNode();
    await execute({
      params: {
        uuid
      },
      data
    });
    await tryConnectNode({
      params: {
        uuid
      }
    });
    await refresh(true);
  };

  return {
    response: state,
    remoteNodes,
    operationForm,
    currentStatus,
    refreshLoading,
    refresh,
    addNode,
    deleteNode,
    updateNode
  };
}

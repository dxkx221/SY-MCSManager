import { t } from "@/lang/i18n";
import { useAppStateStore } from "@/stores/useAppStateStore";
import axios, { CanceledError } from "axios";
import {
  computed,
  effectScope,
  getCurrentInstance,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
  type EffectScope
} from "vue";

export interface ComputedOverviewResponse extends IPanelOverviewResponse {
  totalInstance: number;
  runningInstance: number;
  cpu: number;
  mem: number;
  remote: ComputedNodeInfo[];
}

export interface ComputedNodeInfo extends IPanelOverviewRemoteResponse {
  platformText?: string;
  cpuInfo?: string;
  instanceStatus?: string;
  memText?: string;
  cpuChartData?: number[];
  memChartData?: number[];
}

function computeResponseData(data: IPanelOverviewResponse): ComputedOverviewResponse {
  let totalInstance = 0;
  let runningInstance = 0;
  const remote = (data.remote ?? []).map((node): ComputedNodeInfo => {
    if (node.instance) {
      totalInstance += node.instance.total;
      runningInstance += node.instance.running;
    }
    if (!node.system || !node.instance || !node.cpuMemChart) return node;

    const free = (node.system.freemem / 1024 ** 3).toFixed(1);
    const total = (node.system.totalmem / 1024 ** 3).toFixed(1);
    const used = (Number(total) - Number(free)).toFixed(1);
    return {
      ...node,
      platformText: node.system.platform === "win32" ? "windows" : node.system.platform || "--",
      instanceStatus: `${node.instance.running} / ${node.instance.total}`,
      cpuInfo: `${(node.system.cpuUsage * 100).toFixed(1)}%`,
      memText: `${used}G / ${total}G`,
      cpuChartData: node.cpuMemChart.map((sample) => sample.cpu),
      memChartData: node.cpuMemChart.map((sample) => sample.mem)
    };
  });

  return {
    ...data,
    remote,
    totalInstance,
    runningInstance,
    cpu: Number((data.system.cpu * 100).toFixed(0)),
    mem: Number(((data.system.freemem / data.system.totalmem) * 100).toFixed(0))
  };
}

const POLL_INTERVAL = 3000;
const state = shallowRef<ComputedOverviewResponse>();
const isLoading = ref(false);
const isReady = computed(() => state.value !== undefined);
let consumers = 0;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let sessionScope: EffectScope | undefined;
let activeRequest: ReturnType<typeof startRequest> | undefined;
let queuedRefresh:
  | {
      force: boolean;
      manual: boolean;
      resolve: (response: Promise<ComputedOverviewResponse>) => void;
      reject: (reason: unknown) => void;
      promise: Promise<ComputedOverviewResponse>;
    }
  | undefined;

function getSession() {
  const user = useAppStateStore().state.userInfo;
  return user && user.permission >= 10
    ? JSON.stringify([user.uuid, user.token, user.permission])
    : null;
}

function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = undefined;
}

function canPoll() {
  return consumers > 0 && !document.hidden && getSession() !== null;
}

function refreshAutomatically() {
  if (canPoll()) void requestRefresh(false, false).catch(() => undefined);
}

function handleVisibility() {
  stopPolling();
  refreshAutomatically();
}

function watchSession() {
  if (sessionScope) return;
  sessionScope = effectScope(true);
  sessionScope.run(() => {
    watch(
      getSession,
      () => {
        resetOverview();
        refreshAutomatically();
      },
      { flush: "sync" }
    );
  });
}

function stopWatchingSession() {
  sessionScope?.stop();
  sessionScope = undefined;
}

function resetOverview() {
  stopPolling();
  queuedRefresh?.reject(new CanceledError());
  queuedRefresh = undefined;
  activeRequest?.controller.abort();
  state.value = undefined;
}

function finishRequest() {
  activeRequest = undefined;
  const next = queuedRefresh;
  queuedRefresh = undefined;
  if (next && (next.manual || canPoll())) {
    next.resolve(startRequest(next.force).promise);
  } else {
    next?.reject(new CanceledError());
    if (canPoll()) pollTimer = setTimeout(refreshAutomatically, POLL_INTERVAL);
    if (!consumers) stopWatchingSession();
    isLoading.value = false;
  }
}

function startRequest(force: boolean) {
  stopPolling();
  const controller = new AbortController();
  // This endpoint is admin-only. Avoid the generic API cache, whose key omits the session.
  const promise = axios
    .get<IPanelResponseProtocol>("./api/overview", {
      headers: { "Cache-Control": "no-cache" },
      params: force ? { _force: Date.now() } : undefined,
      signal: controller.signal,
      timeout: 30_000
    })
    .then(({ data }) => {
      if (controller.signal.aborted) throw new CanceledError();
      if (data?.status !== 200 || !data.data?.system) {
        if (data?.status === 401 || data?.status === 403) state.value = undefined;
        throw new Error(typeof data?.data === "string" ? data.data : t("TXT_CODE_1d8f3c33"));
      }
      const result = computeResponseData(data.data);
      if (consumers) state.value = result;
      return result;
    })
    .catch((error: unknown) => {
      if (controller.signal.aborted) throw new CanceledError();
      if (axios.isAxiosError<IPanelResponseProtocol>(error)) {
        const status = error.response?.status;
        if (status === 401 || status === 403) state.value = undefined;
        const message = error.response?.data?.data;
        if (typeof message === "string") throw new Error(message);
      }
      throw error;
    })
    .finally(finishRequest);
  const request = { controller, promise };
  activeRequest = request;
  isLoading.value = true;
  return request;
}

async function requestRefresh(force: boolean, manual: boolean): Promise<ComputedOverviewResponse> {
  if (!getSession()) throw new Error(t("TXT_CODE_permission.forbidden"));
  watchSession();

  if (!force && activeRequest && !activeRequest.controller.signal.aborted) {
    return activeRequest.promise;
  }
  if (!activeRequest) return startRequest(force).promise;

  // A forced refresh may follow a mutation made after the active request started.
  if (!queuedRefresh) {
    let resolve!: (response: Promise<ComputedOverviewResponse>) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<ComputedOverviewResponse>((finish, cancel) => {
      resolve = finish;
      reject = cancel;
    });
    queuedRefresh = { force, manual, resolve, reject, promise };
  } else {
    queuedRefresh.force ||= force;
    queuedRefresh.manual ||= manual;
  }
  return queuedRefresh.promise;
}

function refresh(forceRequest = false) {
  return requestRefresh(forceRequest, true);
}

export function useOverviewInfo() {
  if (getCurrentInstance()) {
    onMounted(() => {
      if (++consumers !== 1) return;
      watchSession();
      document.addEventListener("visibilitychange", handleVisibility);
      refreshAutomatically();
    });

    onUnmounted(() => {
      if (--consumers !== 0) return;
      document.removeEventListener("visibilitychange", handleVisibility);
      resetOverview();
      stopWatchingSession();
    });
  }

  return { state, isLoading, isReady, refresh, execute: null };
}

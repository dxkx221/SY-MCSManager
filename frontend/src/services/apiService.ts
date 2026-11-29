import { useAppStateStore } from "@/stores/useAppStateStore";
import { reportErrorMsg } from "@/tools/validator";
import type { AxiosError, AxiosRequestConfig } from "axios";
import axios from "axios";
import EventEmitter from "eventemitter3";
import cloneDeep from "lodash/cloneDeep";

axios.defaults.headers.common["X-Requested-With"] = "XMLHttpRequest";
axios.interceptors.request.use(async (config) => {
  const { state } = useAppStateStore();
  if (!config.params) config.params = {};
  config.params.token = state.userInfo?.token;
  return config;
});

export interface RequestConfig extends AxiosRequestConfig {
  forceRequest?: boolean;
  errorAlert?: boolean;
}
interface ResponseDataRecord {
  timestamp: number;
  data: any;
}

interface PacketProtocol<T> {
  data: T;
  status: number;
  time: number;
}

/**
 * 取出 index.html 在 HTML 解析阶段就发出去的预取响应。
 *
 * 命中且 status === 200 时返回 data，调用方就不用再发一次网络请求。
 * 命中但 status !== 200 时（例如未登录的 403、后端的 500），
 * 预取结果本身就是最终答案，直接按错误路径抛出，同样不再重发。
 * 只有"没预取"或"预取请求本身失败"才返回 undefined，让调用方走 axios。
 */
async function takePrefetchedResponse<T>(url?: string): Promise<T | undefined> {
  if (!url) return undefined;
  const registry = (window as any).__mcsPrefetch as
    | Record<string, Promise<PacketProtocol<unknown> | null> | undefined>
    | undefined;
  if (!registry) return undefined;

  // subscribe() 会把 url 规范化成 "./api/xxx"，注册表里用的是 "/api/xxx"
  const key = url.replace(/^\./, "");
  const task = registry[key];
  if (!task) return undefined;
  delete registry[key];

  let payload: PacketProtocol<unknown> | null = null;
  try {
    payload = await task;
  } catch {
    return undefined; // 预取请求本身失败，走正常请求
  }
  if (!payload) return undefined;

  if (payload.status === 200) return payload.data as T;
  throw new Error(String(payload.data ?? "Request failed"));
}

class ApiService {
  private readonly event = new EventEmitter();
  private readonly responseMap = new Map<string, ResponseDataRecord>();
  private readonly RESPONSE_CACHE_TIME = 1000 * 2;
  private readonly REQUEST_CACHE_TIME = 100;

  public async subscribe<T>(config: RequestConfig): Promise<T | undefined> {
    if (!config.url) throw new Error("ApiService: RequestConfig: 'url' is empty!");

    config = cloneDeep(config);
    // filter and clean up expired cache tables
    this.responseMap.forEach((value, key) => {
      if (value.timestamp + this.RESPONSE_CACHE_TIME < Date.now()) {
        this.responseMap.delete(key);
      }
    });

    if (config.url?.startsWith("/")) {
      config.url = "." + config.url;
    }

    if (config.forceRequest === true) {
      config.params = config?.params || {};
      config.params._force = Date.now();
      return await this.sendRequest<T>(config);
    }

    const reqId = encodeURIComponent(
      [
        String(config.method),
        String(config.url),
        JSON.stringify(config.data ?? {}),
        JSON.stringify(config.params ?? {})
      ].join("")
    );

    return new Promise((resolve, reject) => {
      this.event.once(reqId, (data: any) => {
        if (data instanceof Error) {
          if (config.errorAlert === true) {
            reportErrorMsg(data.message);
          }
          reject(data);
        } else {
          data = cloneDeep(data);
          resolve(data);
        }
      });

      if (this.responseMap.has(reqId) && !config.forceRequest) {
        const cache = this.responseMap.get(reqId) as ResponseDataRecord;
        if (cache.timestamp + this.RESPONSE_CACHE_TIME > Date.now()) {
          return this.event.emit(reqId, cache.data);
        }
      }

      if (this.event.listenerCount(reqId) <= 1 || config.forceRequest === true) {
        this.sendRequest(config, reqId);
      }
    });
  }

  private async sendRequest<T>(config: RequestConfig, reqId?: string) {
    try {
      // Force request!
      if (!reqId) {
        const { data: result } = await axios<PacketProtocol<T>>(config);
        return result?.data;
      }

      // Request cache
      const startTime = Date.now();
      if (!config.timeout) config.timeout = 1000 * 30;

      // 优先复用 index.html 在解析阶段就发出去的预取响应，省掉这次往返。
      const prefetched = await takePrefetchedResponse<T>(config.url);
      const realData =
        prefetched !== undefined
          ? prefetched
          : (await axios<PacketProtocol<T>>(config)).data.data;

      const endTime = Date.now();
      const reqSpeed = endTime - startTime;
      if (reqSpeed < this.REQUEST_CACHE_TIME) await this.wait(this.REQUEST_CACHE_TIME - reqSpeed);
      this.responseMap.set(reqId, {
        timestamp: Date.now(),
        data: realData
      });
      this.event.emit(reqId, realData);
    } catch (error: AxiosError | Error | any) {
      const axiosErr = error as AxiosError;
      const otherErr = error as Error | any;
      if (axiosErr?.response?.data) {
        const protocol = axiosErr?.response?.data as IPanelResponseProtocol;
        if (protocol.data && protocol.status !== 200) {
          this.throwRequestError(reqId, String(protocol.data));
          return;
        }
      }
      this.throwRequestError(reqId, otherErr);
    }
  }

  private throwRequestError(reqId?: string, error?: any) {
    if (!(error instanceof Error)) error = new Error(error);

    if (reqId) {
      this.event.emit(reqId, error);
    } else {
      throw error;
    }
  }

  private wait(time: number) {
    return new Promise((resolve) => {
      setTimeout(() => {
        resolve(null);
      }, time);
    });
  }
}

export const apiService = new ApiService();

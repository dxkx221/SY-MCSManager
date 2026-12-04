import { Mutex } from "async-mutex";
import { $t } from "../i18n";

export const mutexMap = new WeakMap<Function, Mutex>();
export const mutexIdMap = new Map<string, Mutex>();

export async function execWithMutex<T>(fn: () => Promise<T>): Promise<T> {
  let mutex = mutexMap.get(fn);
  if (!mutex) {
    mutex = new Mutex();
    mutexMap.set(fn, mutex);
  }
  const releaseLock = await mutex.acquire();
  try {
    return await fn();
  } finally {
    releaseLock();
    if (!mutex.isLocked() && mutexMap.get(fn) === mutex) {
      mutexMap.delete(fn);
    }
  }
}

export async function execWithMutexId<T>(
  id: string,
  fn: () => Promise<T>,
  waitTimeoutMs?: number
) {
  let mutex = mutexIdMap.get(id);
  if (!mutex) {
    mutex = new Mutex();
    mutexIdMap.set(id, mutex);
  }
  const pending = mutex.acquire();
  if (waitTimeoutMs && waitTimeoutMs > 0) {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), waitTimeoutMs);
    });
    const winner = await Promise.race([pending.then(() => "acquired" as const), timeout]);
    if (timer) clearTimeout(timer);
    if (winner === "timeout") {
      // The pending acquisition would otherwise hold the lock once it resolves.
      void pending.then((release) => release()).catch(() => undefined);
      throw new Error($t("TXT_CODE_MUTEX_BUSY"));
    }
  }
  const releaseLock = await pending;
  try {
    return await fn();
  } finally {
    releaseLock();
    if (!mutex.isLocked() && mutexIdMap.get(id) === mutex) {
      mutexIdMap.delete(id);
    }
  }
}

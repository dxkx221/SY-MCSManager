import { getNetworkModeList } from "@/services/apis/envImage";
import { ref } from "vue";

const DEFAULT_NETWORK_MODE = "bridge";

function mergeNetworkModes(currentMode: string, modes: string[]): string[] {
  return Array.from(
    new Set([currentMode.trim(), DEFAULT_NETWORK_MODE, ...modes.map((mode) => mode.trim())])
  ).filter(Boolean);
}

export function useDockerNetworkModes() {
  const networkModes = ref<string[]>([DEFAULT_NETWORK_MODE]);
  const networkModesLoading = ref(false);
  const activeDaemonId = ref("");
  const { execute } = getNetworkModeList();

  const loadNetworkModes = async (
    daemonId: string,
    currentMode = DEFAULT_NETWORK_MODE
  ): Promise<void> => {
    activeDaemonId.value = daemonId;
    networkModes.value = mergeNetworkModes(currentMode, []);
    if (!daemonId) return;

    networkModesLoading.value = true;
    try {
      const result = await execute({ params: { daemonId } });
      if (activeDaemonId.value !== daemonId) return;
      networkModes.value = mergeNetworkModes(
        currentMode,
        (result.value ?? []).map((item) => item.Name)
      );
    } catch {
      // Keep bridge and the saved mode available when the daemon cannot be queried.
    } finally {
      if (activeDaemonId.value === daemonId) networkModesLoading.value = false;
    }
  };

  return { networkModes, networkModesLoading, loadNetworkModes };
}

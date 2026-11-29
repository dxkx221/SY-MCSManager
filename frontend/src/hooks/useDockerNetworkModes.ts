import { getNetworkModeList } from "@/services/apis/envImage";
import { ref } from "vue";

const STANDARD_NETWORK_MODES = ["bridge", "host", "none"];

export function useDockerNetworkModes() {
  const networkModes = ref([...STANDARD_NETWORK_MODES]);
  const networkModesLoading = ref(false);
  let networkRequest = 0;

  const loadNetworkModes = async (daemonId: string): Promise<void> => {
    const request = ++networkRequest;
    networkModes.value = [...STANDARD_NETWORK_MODES];
    networkModesLoading.value = Boolean(daemonId);
    if (!daemonId) return;

    try {
      const result = await getNetworkModeList().execute({ params: { daemonId } });
      if (request !== networkRequest) return;
      const names = (result.value ?? []).map((item) => item.Name.trim()).filter(Boolean);
      networkModes.value = [...new Set([...STANDARD_NETWORK_MODES, ...names])];
    } catch {
      // Keep the standard choices available when the daemon cannot be queried.
    } finally {
      if (request === networkRequest) networkModesLoading.value = false;
    }
  };

  return { networkModes, networkModesLoading, loadNetworkModes };
}

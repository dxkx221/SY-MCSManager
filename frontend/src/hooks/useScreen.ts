import { onMounted, onUnmounted, ref } from "vue";

export function useScreen() {
  const mediaQuery = window.matchMedia("(max-width: 992px)");
  const isPhone = ref(mediaQuery.matches);

  const fn = (e: MediaQueryListEvent) => (isPhone.value = e.matches);

  onMounted(() => {
    isPhone.value = mediaQuery.matches;
    mediaQuery.addEventListener("change", fn);
  });

  onUnmounted(() => {
    mediaQuery.removeEventListener("change", fn);
  });

  return { isPhone };
}

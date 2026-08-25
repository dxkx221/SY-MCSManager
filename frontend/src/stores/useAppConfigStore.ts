/* eslint-disable no-unused-vars */
import logo from "@/assets/logo.png";
import { getCurrentLang, setLanguage } from "@/lang/i18n";
import { AppTheme, THEME_KEY } from "@/types/const";
import { createGlobalState, useBreakpoints, useLocalStorage, usePreferredDark } from "@vueuse/core";
import { theme as antTheme } from "ant-design-vue";
import type { ThemeConfig } from "ant-design-vue/es/config-provider/context";
import { computed, reactive, ref, watch } from "vue";
import { useLayoutConfigStore } from "./useLayoutConfig";

export const useAppConfigStore = createGlobalState(() => {
  const isPreferredDark = usePreferredDark();
  const { getSettingsConfig } = useLayoutConfigStore();

  const theme: ThemeConfig = reactive({
    algorithm: antTheme.defaultAlgorithm,
    token: {
      fontSizeLG: 14,
      fontSizeSM: 12,
      fontSizeXL: 18,
      colorPrimary: "#C85F7E",
      colorInfo: "#52728A",
      colorLink: "#AD4968",
      colorLinkHover: "#923B58",
      colorLinkActive: "#7B304A",
      borderRadius: 10
    }
  });
  const appConfig = reactive({
    logoImage: logo as string
  });

  const logoImage = computed(() => appConfig.logoImage);

  const currentTheme = useLocalStorage<AppTheme>(THEME_KEY, AppTheme.LIGHT);

  const isDarkTheme = computed(() => false);

  const hasBgImage = ref(false);

  /** Main app nav layout: "left" = sidebar, "right" = top header only. Filled by initAppTheme(). */
  const sidebarPosition = ref<"left" | "right">("left");

  /** Whether to show the left sidebar; when false, only top header (AppHeader) is used. */
  const breakpoints = useBreakpoints({ sidebar: 1180 });
  const isWideEnoughForSidebar = breakpoints.greaterOrEqual("sidebar");
  const useSidebarLayout = computed(
    () => sidebarPosition.value === "left" && isWideEnoughForSidebar.value
  );

  const setLogoImage = (url?: string) => {
    appConfig.logoImage = url || logo;
  };

  const handleLogoError = () => {
    appConfig.logoImage = logo;
  };

  const setFaviconImage = async (url?: string) => {
    let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!icon) {
      icon = document.createElement("link");
      icon.rel = "icon";
      document.head.appendChild(icon);
    }
    icon.href = "/favicon.ico";
    if (!url) return;
    try {
      const response = await fetch(url, { method: "HEAD", cache: "no-store" });
      if (response.ok && response.headers.get("content-type")?.startsWith("image/")) {
        icon.href = url;
      }
    } catch {
      // Keep the bundled favicon when the custom asset cannot be reached.
    }
  };

  const setBackgroundImage = (url: string) => {
    const body = document.querySelector("body");
    if (body) {
      body.style.backgroundSize = "cover";
      body.style.backgroundPosition = "center";
      body.style.backgroundRepeat = "no-repeat";
      body.style.backgroundImage = `linear-gradient(135deg, rgba(255,244,252,0.32), rgba(236,248,255,0.24) 48%, rgba(247,241,255,0.3) 100%), url(${url})`;
      body.classList.remove("app-dark-extend-theme");
      body.classList.add("app-light-extend-theme");

      hasBgImage.value = true;
    }
  };

  const setLight = () => {
    theme.algorithm = antTheme.defaultAlgorithm;
    theme.token = {
      ...theme.token,
      colorPrimary: "#C85F7E",
      colorInfo: "#52728A",
      colorLink: "#AD4968",
      colorLinkHover: "#923B58",
      colorLinkActive: "#7B304A",
      colorText: "#263740",
      colorTextSecondary: "#536773",
      colorBorder: "#B9C8CF",
      colorBgContainer: "#FAFDFF"
    };
    document.body.classList.add("app-light-theme");
    document.body.classList.remove("app-dark-theme");
    document.body.classList.remove("app-dark-extend-theme");
  };

  const setDark = () => {
    theme.algorithm = antTheme.darkAlgorithm;
    theme.token = {
      ...theme.token,
      colorPrimary: "#A996D6",
      colorInfo: "#AEB6D0",
      colorLink: "#B8A7E1",
      colorLinkHover: "#C9BAEC",
      colorLinkActive: "#8E7BBE",
      colorText: "rgba(239,243,250,0.9)",
      colorTextSecondary: "rgba(206,216,226,0.74)",
      colorTextTertiary: "rgba(174,186,196,0.62)",
      colorBorder: "rgba(226,232,255,0.16)",
      colorBgContainer: "rgba(18,22,38,0.72)",
      colorBgElevated: "rgba(18,23,34,0.94)"
    };
    document.body.classList.add("app-dark-theme");
    document.body.classList.remove("app-light-theme");
  };

  const resetTheme = () => (currentTheme.value = AppTheme.LIGHT);

  const initAppTheme = async () => {
    currentTheme.value = AppTheme.LIGHT;
    setLight();

    const frontendSettings = await getSettingsConfig();
    setLogoImage(frontendSettings?.theme?.logoImage);
    await setFaviconImage(frontendSettings?.theme?.faviconImage);
    if (frontendSettings?.theme?.backgroundImage)
      setBackgroundImage(frontendSettings.theme.backgroundImage);
    const pos = frontendSettings?.theme?.sidebarPosition;
    sidebarPosition.value = pos === "left" || pos === "right" ? pos : "left";
  };

  const setTheme = (t: AppTheme) => {
    currentTheme.value = AppTheme.LIGHT;
    initAppTheme();
  };

  const changeLanguage = (lang: string) => {
    setLanguage(lang);
  };

  const getCurrentLanguage = () => {
    return getCurrentLang() ?? "en_us";
  };

  watch(isPreferredDark, () => initAppTheme());

  return {
    appConfig,
    logoImage,
    hasBgImage,
    sidebarPosition,
    useSidebarLayout,
    setLogoImage,
    handleLogoError,
    setFaviconImage,
    changeLanguage,
    getCurrentLanguage,
    isDarkTheme,
    initAppTheme,
    setTheme,
    setBackgroundImage,
    currentTheme,
    themeConfig: theme
  };
});

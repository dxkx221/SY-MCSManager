// I18n init configuration (Frontend)

import { updateSettings } from "@/services/apis";
import { useAppStateStore } from "@/stores/useAppStateStore";
import { createI18n, type I18n } from "vue-i18n";

// DO NOT I18N
// If you want to add the language of your own country, you need to add the code here.
export const SUPPORTED_LANGS = [
  {
    label: `English`,
    value: `en_us`
  },
  {
    label: `简体中文`,
    value: `zh_cn`
  },
  {
    label: `繁體中文`,
    value: `zh_tw`
  },
  {
    label: `日本語`,
    value: `ja_jp`
  },
  {
    label: `Русский`,
    value: `ru_ru`
  },
  {
    label: `Deutsch`,
    value: `de_de`
  },
  {
    label: `Français`,
    value: `fr_fr`
  },
  {
    label: `Português Brasileiro`,
    value: `pt_br`
  },
  {
    label: `Thai`,
    value: `th_th`
  },
  {
    label: `Español`,
    value: `es_es`
  },
  {
    label: `한국어`,
    value: `ko_kr`
  },
  {
    label: `Türkçe`,
    value: `tr_tr`
  }
];

export const LANGUAGE_KEY = "LANGUAGE";

let i18n: I18n;

export function toStandardLang(lang?: string) {
  if (!lang) return "en_us";
  return lang.replace("-", "_").toLowerCase();
}

export async function initInstallPageFlow(language: string) {
  await updateSettings().execute({
    data: {
      language
    }
  });
  return language;
}

// I18n init configuration
// If you want to add the language of your own country, you need to add the code here.
const messages: Record<string, any> = {};
const normalizeLangModule = (langModule: any) => {
  // `import.meta.glob` returns module objects; JSON content lives on `default`.
  // Falling back keeps compatibility if a plugin already returns plain objects.
  return langModule?.default ?? langModule;
};

// Keep the collaboration mobile actions readable even if a stale server-side
// locale cache still contains the historical question-mark placeholders.
const repairKnownChinesePlaceholders = (lang: string, localeMessages: Record<string, any>) => {
  if (lang !== "zh_cn" || !localeMessages || typeof localeMessages !== "object") return;

  const repairs: Record<string, string> = {
    COLLAB_MY_INSTANCES: "我的实例",
    COLLAB_ACTION_START: "启动",
    COLLAB_ACTION_STOP: "停止",
    COLLAB_ACTION_RESTART: "重启",
    COLLAB_CONFIRM_INSTANCE_ACTION: "确定要{action}此实例吗？",
    COLLAB_CONFIRM: "确认",
    COLLAB_CANCEL: "取消",
    COLLAB_INSTANCE_ACTION_SENT: "{action}命令已发送",
    COLLAB_INSTANCE_ACTION_FAILED: "实例操作失败",
    COLLAB_OPEN_TERMINAL: "终端",
    COLLAB_NO_MANAGEABLE_INSTANCES: "没有可管理的实例"
  };

  for (const [key, value] of Object.entries(repairs)) {
    const current = localeMessages[key];
    if (typeof current !== "string" || /^\?+$/.test(current.replace(/\{[^}]+\}/g, "")) || current.includes("?".repeat(4))) {
      localeMessages[key] = value;
    }
  }
};
async function initI18n(lang: string) {
  const { state } = useAppStateStore();
  lang = toStandardLang(lang);

  const langFiles = import.meta.glob("../../../languages/*.json");
  for (const path in langFiles) {
    const langFile = langFiles[path];
    if (typeof langFile !== "function") continue;

    if (state.isInstall) {
      if (!toStandardLang(path).includes(lang)) continue;
      messages[lang] = normalizeLangModule(await langFiles[path]());
      repairKnownChinesePlaceholders(lang, messages[lang]);
      break;
    }

    for (const l of SUPPORTED_LANGS) {
      if (!toStandardLang(path).includes(l.value)) continue;
      messages[l.value] = normalizeLangModule(await langFiles[path]());
      repairKnownChinesePlaceholders(l.value, messages[l.value]);
    }
  }

  i18n = createI18n({
    allowComposition: true,
    globalInjection: true,
    locale: lang,
    fallbackLocale: toStandardLang("en_us"),
    messages: messages
  });
}

export function getI18nInstance() {
  return i18n;
}

const getSupportLanguages = (): string[] => {
  return SUPPORTED_LANGS.map((v) => v.value);
};

const searchSupportLanguage = (lang: string) => {
  const findLang = getSupportLanguages().find((v) => v.includes(toStandardLang(lang)));
  if (findLang) return findLang;
  return "en_us";
};

const setLanguage = (lang: string, reload = true) => {
  lang = toStandardLang(lang);
  localStorage.setItem(LANGUAGE_KEY, lang);
  i18n.global.locale = lang;
  if (reload) window.location.reload();
};

const getCurrentLang = (): string => {
  const curLang = String(i18n.global.locale).toLowerCase();
  return searchSupportLanguage(curLang);
};

// Only for first install page
const getInitLanguage = (): string => {
  const curLang = String(i18n.global.locale).toLowerCase();
  const lang = searchSupportLanguage(curLang);
  if (lang !== "zh_cn" && lang !== "zh_tw") {
    return "en_us";
  }
  return lang;
};

const isCN = () => {
  return (
    getCurrentLang() === "zh_cn" ||
    getCurrentLang() === "zh_tw" ||
    window.navigator.language.includes("zh")
  );
};

const isEN = () => {
  return getCurrentLang() === "en_us";
};

const $t = (...args: any[]): string => {
  // i18n 实例是 initI18n() 里 await 动态 import 语言包之后才赋值的，
  // 而 router.ts 在模块顶层就用 t() 生成路由名 —— 一旦时序抢先，
  // 原来的写法会直接读 undefined.global 抛错，整页白屏或路由名全部变空。
  // 这里兜底：实例没准备好时原样返回 key，至少不会崩、也不会丢名字。
  const instance = i18n as I18n | undefined;
  if (!instance || !instance.global || typeof instance.global.t !== "function") {
    return String(args[0] ?? "");
  }
  return (instance.global.t as Function)(...args);
};
const t = $t;

(window as any).setLang = setLanguage;

export {
  $t,
  getCurrentLang,
  getInitLanguage,
  getSupportLanguages,
  initI18n,
  isCN,
  isEN,
  searchSupportLanguage,
  setLanguage,
  t
};


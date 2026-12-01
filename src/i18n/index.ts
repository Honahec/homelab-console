import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";
import zhCN from "./zh-CN.json";

const preference = "homelab-console.language";
export const languages = { en: "English", "zh-CN": "中文" } as const;
export type Language = keyof typeof languages;

function initialLanguage(): Language {
  try {
    if (localStorage.getItem(preference) === "zh-CN") return "zh-CN";
  } catch {
    // Storage may be unavailable in a restricted browser.
  }
  return "en";
}

i18n.on("languageChanged", (language) => {
  document.documentElement.lang = language;
  document.title = i18n.t("app.name");
});

void i18n.use(initReactI18next).init({
  lng: initialLanguage(),
  fallbackLng: "en",
  supportedLngs: Object.keys(languages),
  load: "currentOnly",
  resources: { en: { translation: en }, "zh-CN": { translation: zhCN } },
  interpolation: { escapeValue: false },
  initAsync: false,
});

export function selectLanguage(language: Language) {
  void i18n.changeLanguage(language);
  try {
    localStorage.setItem(preference, language);
  } catch {
    // The selection still applies to the current document.
  }
}

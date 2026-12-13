// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { en, type Catalog, type CatalogKey } from "./i18n/en";
import { locales } from "./i18n/locales";
import { tr } from "./i18n/tr";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("desktop language", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.lang = "";
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test.each([
    ["tr-TR", "tr", "Ayarlar"],
    ["en-GB", "en", "Settings"],
    ["de-AT", "de", "Einstellungen"],
    ["es-MX", "es", "Ajustes"],
    ["fr-FR", "en", "Settings"],
  ])("selects the first-launch language for system locale %s", async (systemLocale, language, title) => {
    vi.stubGlobal("__REVIA_SYSTEM_LOCALE__", systemLocale);
    vi.spyOn(window.navigator, "language", "get").mockReturnValue("tr-TR");
    const { translate } = await import("./i18n");
    expect(translate("settings.title")).toBe(title);
    expect(document.documentElement.lang).toBe(language);
    expect(localStorage.getItem("revia-language")).toBeNull();
  });

  test("uses the browser's language when a saved preference is invalid and no system locale was supplied", async () => {
    localStorage.setItem("revia-language", "unsupported");
    vi.spyOn(window.navigator, "language", "get").mockReturnValue("tr-TR");
    const { getLocale, translate } = await import("./i18n");
    expect(getLocale()).toBe("tr-TR");
    expect(translate("settings.title")).toBe("Ayarlar");
    expect(document.documentElement.lang).toBe("tr");
  });

  test("keeps a saved language when the system language differs", async () => {
    localStorage.setItem("revia-language", "en");
    vi.stubGlobal("__REVIA_SYSTEM_LOCALE__", "tr-TR");
    const { translate } = await import("./i18n");
    expect(translate("settings.title")).toBe("Settings");
    expect(document.documentElement.lang).toBe("en");
  });

  test("applies and reloads a saved language, with localized numbers", async () => {
    const { getLocale, setLanguage, translate } = await import("./i18n");
    setLanguage("tr");
    expect(document.documentElement.lang).toBe("tr");
    expect(getLocale()).toBe("tr-TR");
    expect(translate("home.changesSinceLastVisit", { count: 1200 }))
      .toBe("Son ziyaretinizden bu yana 1.200 sayfa değişti");

    vi.resetModules();
    const reloaded = await import("./i18n");
    expect(reloaded.translate("settings.title")).toBe("Ayarlar");
    reloaded.setLanguage("en");
    expect(reloaded.translate("settings.title")).toBe("Settings");
    expect(localStorage.getItem("revia-language")).toBe("en");
  });

  test("uses the English catalog when a Turkish key is missing", async () => {
    localStorage.setItem("revia-language", "tr");
    vi.doMock("./i18n/tr", () => ({ tr: { "settings.appearance.language": "Dil" } }));
    try {
      const { getLocale, translate } = await import("./i18n");
      expect(getLocale()).toBe("tr-TR");
      expect(translate("settings.appearance.language")).toBe("Dil");
      expect(translate("settings.title")).toBe("Settings");
      expect(translate("settings.about.version", { version: "1.0.0" })).toBe("Version 1.0.0");
    } finally {
      vi.doUnmock("./i18n/tr");
    }
  });

  test("translates relay errors and preserves the native diagnostic", async () => {
    const { setLanguage, translate } = await import("./i18n");
    const { authErrorText } = await import("./auth-api");
    const error = "Could not reach the relay at http://[::1]:8787: connection refused";
    expect(authErrorText(error, translate)).toBe(error);
    setLanguage("tr");
    expect(authErrorText(error, translate)).toBe(
      "http://[::1]:8787 adresindeki eşitleme sunucusuna ulaşılamadı. Ayrıntı: connection refused",
    );
    expect(authErrorText("Relay 502: Bad Gateway", translate)).toBe(
      "Eşitleme sunucusu 502 hatası döndürdü. Ayrıntı: Bad Gateway",
    );
    expect(authErrorText("Sign-in was denied on GitHub", translate)).toBe("GitHub'da oturum açma isteği reddedildi.");
    expect(authErrorText("External diagnostic", translate)).toBe("External diagnostic");
  });

  test("picks the plural form from the language's rules", async () => {
    const { setLanguage, translate } = await import("./i18n");
    expect(translate("dates.dayCount", { count: 1 })).toBe("1 day");
    expect(translate("dates.dayCount", { count: 0 })).toBe("0 days");
    expect(translate("dates.dayCount", { count: 2 })).toBe("2 days");
    setLanguage("tr");
    expect(translate("dates.dayCount", { count: 1 })).toBe(tr["dates.dayCount.one"].replace("{count}", "1"));
    expect(translate("dates.dayCount", { count: 5 })).toBe(tr["dates.dayCount.other"].replace("{count}", "5"));
  });

  test("uses categories English lacks and degrades a missing one to the language's other form", async () => {
    localStorage.setItem("revia-language", "tr");
    vi.doMock("./i18n/locales", async (importOriginal) => {
      const original = await importOriginal<typeof import("./i18n/locales")>();
      const messages: Catalog = {
        "dates.dayCount.one": "{count} den",
        "dates.dayCount.few": "{count} dny",
        "dates.dayCount.other": "{count} dni",
      };
      const czech = { ...original.locales.tr, intlLocale: "cs-CZ", messages };
      return { ...original, locales: { ...original.locales, tr: czech }, getLocaleDefinition: (language: keyof typeof original.locales) => language === "tr" ? czech : original.locales[language] };
    });
    try {
      const { translate } = await import("./i18n");
      expect(translate("dates.dayCount", { count: 1 })).toBe("1 den");
      expect(translate("dates.dayCount", { count: 3 })).toBe("3 dny");
      expect(translate("dates.dayCount", { count: 7 })).toBe("7 dni");
      // Czech has a "many" category for fractions, which this catalog leaves out.
      expect(translate("dates.dayCount", { count: 1.5 })).toBe("1,5 dni");
      // Keys the catalog lacks entirely come from English.
      expect(translate("home.dueToday", { count: 1 })).toBe("1 task due today");
    } finally {
      vi.doUnmock("./i18n/locales");
    }
  });

  test("every catalog has each plural form its language uses", () => {
    const bases = Object.keys(en).filter((key) => key.endsWith(".other")).map((key) => key.slice(0, -".other".length));
    for (const { intlLocale, messages } of Object.values(locales)) {
      const categories = new Intl.PluralRules(intlLocale).resolvedOptions().pluralCategories;
      const forms = messages as Record<string, string | undefined>;
      for (const base of bases) {
        for (const category of categories) {
          expect(forms[`${base}.${category}`], `${intlLocale} ${base}.${category}`).toBeDefined();
        }
      }
    }
  });

  test("keeps all named placeholders in every catalog", () => {
    for (const { intlLocale, messages } of Object.values(locales)) {
      for (const key of Object.keys(en) as CatalogKey[]) {
        const text = messages[key];
        if (text !== undefined) expect(placeholders(text), `${intlLocale} ${key}`).toEqual(placeholders(en[key]));
      }
    }
  });
});

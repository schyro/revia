import type { Dictionary } from "@blocknote/core";
import { de as editorGerman, en as editorEnglish, es as editorSpanish, tr as editorTurkish } from "@blocknote/core/locales";
import { de } from "./de";
import { en, type Catalog } from "./en";
import { es } from "./es";
import { tr } from "./tr";

type LocaleDefinition = {
  label: string;
  intlLocale: string;
  messages: Catalog;
  editor?: Dictionary;
};

export const fallbackLanguage = "en";

/** Register new catalogs here. Missing messages and editor dictionaries fall back to English. */
export const locales = {
  en: {
    label: "English",
    intlLocale: "en-US",
    messages: en,
    editor: editorEnglish,
  },
  de: {
    label: "Deutsch",
    intlLocale: "de-DE",
    messages: de,
    editor: editorGerman,
  },
  es: {
    label: "Español",
    intlLocale: "es",
    messages: es,
    editor: editorSpanish,
  },
  tr: {
    label: "Türkçe",
    intlLocale: "tr-TR",
    messages: tr,
    editor: editorTurkish,
  },
} as const satisfies Record<string, LocaleDefinition>;

export type Language = keyof typeof locales;

export function getLocaleDefinition(language: Language): LocaleDefinition {
  return locales[language];
}

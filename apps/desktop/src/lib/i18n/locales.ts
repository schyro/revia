import type { Dictionary } from "@blocknote/core";
import { en as editorEnglish, tr as editorTurkish } from "@blocknote/core/locales";
import { en, type MessageKey } from "./en";
import { tr } from "./tr";

type LocaleDefinition = {
  label: string;
  intlLocale: string;
  messages: Partial<Record<MessageKey, string>>;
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

import { create } from "zustand";
import { en, type Catalog, type MessageKey, type PluralKey } from "./i18n/en";
import { fallbackLanguage, getLocaleDefinition, locales, type Language } from "./i18n/locales";

export type { MessageKey, Language, PluralKey };
type Values = Record<string, string | number>;
export type Translate = (key: MessageKey, values?: Values) => string;

export const languages = (Object.keys(locales) as Language[]).map((value) => ({ value, label: locales[value].label }));

/** Validates keys constructed from runtime identifiers, such as icon names. */
export function isMessageKey(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

const STORAGE_KEY = "revia-language";

function readLanguage(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const saved = languages.find(({ value }) => value === stored);
    if (saved) return saved.value;
  } catch {
    // A device language is still available when browser storage is blocked.
  }

  const preferred = typeof window === "undefined" ? "" : window.__REVIA_SYSTEM_LOCALE__ ?? window.navigator.language;
  const subtags = preferred.toLowerCase().split("-");
  while (subtags.length > 0) {
    const tag = subtags.join("-");
    const supported = languages.find(({ value }) => value.toLowerCase() === tag);
    if (supported) return supported.value;
    subtags.pop();
  }
  return fallbackLanguage;
}

export const useLanguage = create<{ language: Language }>(() => ({ language: readLanguage() }));

function applyLanguage({ language }: { language: Language }) {
  if (typeof document !== "undefined") document.documentElement.lang = language;
}

applyLanguage(useLanguage.getState());
useLanguage.subscribe(applyLanguage);

export function setLanguage(language: Language): void {
  useLanguage.setState({ language });
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // The selected language still applies for this session.
  }
}

const pluralKeys: ReadonlySet<string> = new Set(
  Object.keys(en).filter((key) => key.endsWith(".other")).map((key) => key.slice(0, -".other".length)),
);

const isPluralKey = (key: MessageKey): key is PluralKey => pluralKeys.has(key);

function translator(language: Language): Translate {
  const { intlLocale, messages } = getLocaleDefinition(language);
  const fallback: Catalog = en;
  const rules = new Intl.PluralRules(intlLocale);
  const fallbackRules = new Intl.PluralRules(getLocaleDefinition(fallbackLanguage).intlLocale);
  const lookup = (key: MessageKey, values?: Values): string => {
    if (!isPluralKey(key)) return messages[key] ?? en[key];
    const count = typeof values?.count === "number" ? values.count : Number.NaN;
    // A missing category degrades to the language's own `.other` before English.
    return messages[`${key}.${rules.select(count)}`]
      ?? messages[`${key}.other`]
      ?? fallback[`${key}.${fallbackRules.select(count)}`]
      ?? en[`${key}.other`];
  };
  return (key, values) => {
    const text = lookup(key, values);
    if (!values) return text;
    return text.replace(/\{(\w+)\}/g, (token, name: string) => {
      const value = values[name];
      return typeof value === "number" ? value.toLocaleString(intlLocale) : (value ?? token);
    });
  };
}

const translators = Object.fromEntries(languages.map(({ value }) => [value, translator(value)])) as Record<Language, Translate>;

export const translate: Translate = (key, values) => translators[useLanguage.getState().language](key, values);
export const useTranslation = (): Translate => useLanguage((state) => translators[state.language]);
export const getLocale = () => getLocaleDefinition(useLanguage.getState().language).intlLocale;
export const useLocale = () => useLanguage((state) => getLocaleDefinition(state.language).intlLocale);
export const useEditorDictionary = () => useLanguage((state) =>
  getLocaleDefinition(state.language).editor ?? locales[fallbackLanguage].editor,
);

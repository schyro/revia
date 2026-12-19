import {
  Calendar,
  CircleChevronDown,
  CircleDashed,
  Hash,
  Link,
  SquareCheck,
  Tags,
  Type,
  User,
} from "lucide-react";
import type { PropertyType } from "@revia/core";
import { getLocale, type MessageKey } from "../../lib/i18n";

/** Hex per option color name; chips tint these so they work in both themes. */
const optionHex: Record<string, string> = {
  gray: "#8b93a3",
  slate: "#5f6778",
  brown: "#a1795b",
  orange: "#f08a3c",
  yellow: "#dba514",
  green: "#22b07d",
  blue: "#3b82f6",
  purple: "#8b5cf6",
  pink: "#ec4899",
  red: "#ef4444",
};

export function colorHex(color: string): string {
  return optionHex[color] ?? optionHex.gray!;
}

/** Colors for newly created options, most distinct first. */
const newOptionColors = ["blue", "purple", "green", "orange", "pink", "yellow", "red", "brown", "gray", "slate"];

/** Color for a new option of a property that already has `count` options. */
export function nextOptionColor(count: number): string {
  return newOptionColors[count % newOptionColors.length]!;
}

export const propertyTypeMeta: Record<PropertyType, { labelKey: MessageKey; Icon: typeof Type }> = {
  text: { labelKey: "database.propertyType.text", Icon: Type },
  number: { labelKey: "database.propertyType.number", Icon: Hash },
  select: { labelKey: "database.propertyType.select", Icon: CircleChevronDown },
  multiSelect: { labelKey: "database.propertyType.multiSelect", Icon: Tags },
  status: { labelKey: "database.propertyType.status", Icon: CircleDashed },
  date: { labelKey: "common.date", Icon: Calendar },
  person: { labelKey: "database.propertyType.person", Icon: User },
  checkbox: { labelKey: "database.propertyType.checkbox", Icon: SquareCheck },
  url: { labelKey: "database.propertyType.url", Icon: Link },
};

/** Types offered in the UI. Person needs a teamspace (its members come from the data repo). */
export function selectableTypes(inTeamspace: boolean): PropertyType[] {
  const types: PropertyType[] = ["text", "number", "select", "multiSelect", "status", "date", "checkbox", "url"];
  return inTeamspace ? [...types.slice(0, 6), "person", ...types.slice(6)] : types;
}

export const isOptionType = (type: PropertyType) => type === "select" || type === "multiSelect" || type === "status";

export function formatDate(value: string, locale = getLocale()): string {
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return value;
  const date = new Date(y, m - 1, d);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(locale, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

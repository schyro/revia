import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { foldText } from "@revia/core";
import {
  getDefaultReactSlashMenuItems,
  SuggestionMenuController,
  useComponentsContext,
  type DefaultReactSuggestionItem,
  type SuggestionMenuProps,
} from "@blocknote/react";
import type { editorSchema } from "./schema";
import { useTranslation } from "../../lib/i18n";

type SlashEditor = typeof editorSchema.BlockNoteEditor;

/** A slash menu entry with a unique React key (suggested copies repeat titles). */
type SlashItem = DefaultReactSuggestionItem & { menuKey: string };

const STORAGE_KEY = "revia-slash-usage";
const MAX_SUGGESTED = 4;
const MIN_USES = 2;

function readUsage(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function recordUsage(key: string) {
  try {
    const usage = readUsage();
    usage[key] = (Number(usage[key]) || 0) + 1;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(usage));
  } catch {
    // Usage tracking is a convenience; ignore storage failures.
  }
}

/** The `/` menu: BlockNote's default items, with the most used ones first under "Suggested". */
export function SlashMenu({ editor }: { editor: SlashEditor }) {
  const t = useTranslation();
  const getItems = useCallback(
    async (query: string): Promise<SlashItem[]> => {
      // The runtime items carry BlockNote's stable `key`; the React type omits it.
      const defaults = getDefaultReactSlashMenuItems(editor).map((item): SlashItem => {
        const id = (item as { key?: string }).key ?? item.title;
        return {
          ...item,
          menuKey: id,
          onItemClick: () => {
            recordUsage(id);
            item.onItemClick();
          },
        };
      });
      if (query) {
        const search = foldText(query.normalize("NFC"));
        return defaults.filter(({ title, aliases }) =>
          foldText(title).includes(search) || aliases?.some((alias) => foldText(alias).includes(search)),
        );
      }

      const usage = readUsage();
      const suggested = defaults
        .filter((i) => (Number(usage[i.menuKey]) || 0) >= MIN_USES)
        .sort((a, b) => usage[b.menuKey]! - usage[a.menuKey]!)
        .slice(0, MAX_SUGGESTED)
        .map((i): SlashItem => ({ ...i, group: t("editor.slash.suggested"), menuKey: `suggested:${i.menuKey}` }));
      return [...suggested, ...defaults];
    },
    [editor, t],
  );

  return <SuggestionMenuController triggerCharacter="/" getItems={getItems} suggestionMenuComponent={SlashList} />;
}

function SlashList({ items, loadingState, selectedIndex, onItemClick }: SuggestionMenuProps<SlashItem>) {
  const t = useTranslation();
  const components = useComponentsContext();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    rootRef.current?.querySelector(`#bn-suggestion-menu-item-${selectedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  if (!components) return null;
  const { Root, Label, Item, EmptyItem } = components.SuggestionMenu;

  const rows: ReactNode[] = [];
  items.forEach((item, i) => {
    if (item.group !== items[i - 1]?.group) {
      rows.push(
        <Label key={`label:${item.group}:${i}`} className="bn-suggestion-menu-label">
          {item.group}
        </Label>,
      );
    }
    rows.push(
      <Item
        key={item.menuKey}
        className={`bn-suggestion-menu-item${item.size === "small" ? " bn-suggestion-menu-item-small" : ""}`}
        item={item}
        id={`bn-suggestion-menu-item-${i}`}
        isSelected={i === selectedIndex}
        onClick={() => onItemClick?.(item)}
      />,
    );
  });

  return (
    <Root id="bn-suggestion-menu" className="bn-suggestion-menu">
      {rows}
      {rows.length === 0 && loadingState !== "loading-initial" && (
        <EmptyItem className="bn-suggestion-menu-item">{t("common.noMatches")}</EmptyItem>
      )}
    </Root>
  );
}

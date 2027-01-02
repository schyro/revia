import { Fragment, useEffect, useMemo, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { useRouterState } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { foldText } from "@revia/core";
import { matchesAction, shortcutGroupOf, shortcutGroups, shortcutKeys, type ActionGroup } from "../lib/actions";
import { useTranslation } from "../lib/i18n";
import { usePages } from "../lib/workspace";
import { Modal } from "./ui/Dialog";

const OPEN_EVENT = "revia:open-shortcut-list";

/** Opens the shortcut list window from anywhere (for example the command palette). */
export function openShortcutList(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

function Key({ children }: { children: string }) {
  return (
    <kbd className="min-w-5 rounded border border-line bg-panel-2 px-1.5 text-center font-sans text-[12.5px] text-muted">{children}</kbd>
  );
}

/** The app's keyboard shortcuts by section, from the action registry; `filter` keeps matching rows, `first` goes on top. */
export function ShortcutGroups({ filter = "", first = null }: { filter?: string; first?: ActionGroup | null }) {
  const t = useTranslation();
  const groups = useMemo(() => {
    const words = foldText(filter).split(/\s+/).filter(Boolean);
    return shortcutGroups(isTauri(), first)
      .map((group) => ({
        ...group,
        actions: group.actions.filter((action) => {
          const text = foldText(`${t(action.labelKey)} ${t(group.titleKey)}`);
          return words.every((word) => text.includes(word));
        }),
      }))
      .filter((group) => group.actions.length > 0);
  }, [filter, first, t]);

  if (groups.length === 0) return <div className="py-8 text-center text-[13px] text-faint">{t("search.noResults")}</div>;
  return (
    <>
      {groups.map((group) => (
        <section key={group.id} className="mt-5 first:mt-0">
          <h3 className="text-[12px] font-semibold tracking-wider text-faint uppercase">{t(group.titleKey)}</h3>
          <div className="mt-1 divide-y divide-line">
            {group.actions.map((action) => (
              <div key={action.id} className="flex items-center justify-between gap-6 py-2">
                <span className="text-[14px] text-fg">{t(action.labelKey)}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {action.keys!.map((combo, index) => (
                    <Fragment key={combo}>
                      {index > 0 && <span className="text-[12.5px] text-faint">{t("common.or")}</span>}
                      <span className="flex gap-1">
                        {shortcutKeys(combo).map((key, i) => (
                          <Key key={i}>{key}</Key>
                        ))}
                      </span>
                    </Fragment>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

/** The shortcut list window, opened with Mod+/ (pressing it again closes it). Mount once. */
export function ShortcutListDialog() {
  const t = useTranslation();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const pageId = useRouterState({ select: (state) => state.matches.find((match) => match.routeId === "/p/$pageId")?.params.pageId });
  const page = usePages().find((p) => p.id === pageId);

  useEffect(() => {
    const show = () => {
      setFilter("");
      setOpen(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (!matchesAction(event, "shortcuts.show")) return;
      event.preventDefault();
      setOpen((wasOpen) => {
        if (!wasOpen) setFilter("");
        return !wasOpen;
      });
    };
    window.addEventListener(OPEN_EVENT, show);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_EVENT, show);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <Modal open={open} onClose={() => setOpen(false)} label={t("settings.shortcuts.heading")} width={620}>
      <div className="flex h-[min(76vh,720px)] flex-col">
        <div className="px-6 pt-5 pb-3">
          <h2 className="pr-8 text-lg font-semibold tracking-tight">{t("settings.shortcuts.heading")}</h2>
          <div className="mt-3 flex items-center gap-2 rounded-[10px] border border-line bg-panel-2 px-3 py-1.5">
            <Search className="size-3.5 shrink-0 text-faint" />
            <input
              autoFocus
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t("shortcuts.filter")}
              aria-label={t("shortcuts.filter")}
              className="min-w-0 flex-1 bg-transparent text-[13.5px] !outline-none placeholder:text-faint"
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-line px-6 pt-4 pb-6">
          <ShortcutGroups filter={filter} first={shortcutGroupOf(page)} />
        </div>
      </div>
    </Modal>
  );
}

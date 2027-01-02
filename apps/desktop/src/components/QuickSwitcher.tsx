import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { FloatingFocusManager, FloatingOverlay, FloatingPortal, useDismiss, useFloating, useInteractions, useRole } from "@floating-ui/react";
import { ArrowRight, Command, FilePlus, Plus, Search, type LucideIcon } from "lucide-react";
import { hiddenTreeIds, inactiveTreeIds, type PageMeta } from "@revia/core";
import { loadRecentPages, recordRecentPage } from "../lib/recent-pages";
import { prunePreviews, usePageLabel } from "../lib/page-previews";
import { indexScope } from "../lib/search-index";
import { searchPages, type SearchResult } from "../lib/search";
import { ancestorsOf, usePages } from "../lib/workspace";
import { relativeTime } from "./InboxPanel";
import { PageIcon } from "./PageIcon";
import { CheckBox } from "./ui/CheckBox";
import { MOTION, usePresence, type PresenceState } from "../lib/motion";
import { useLocale, useTranslation } from "../lib/i18n";
import { Trans } from "./ui/Trans";
import { ACTIONS, actionHint, matchCommands, matchesAction, type ActionDef, type ActionGroup, type ActionId } from "../lib/actions";
import { useCommandRunners, type CommandRunner } from "../lib/commands";
import { createPageAndOpen } from "../lib/app-shortcuts";
import { useClosablePanel } from "../lib/panel-stack";

const OPEN_EVENT = "revia:open-quick-switcher";
const RECENT_SHOWN = 8;
const DEBOUNCE_MS = 120;

/** Opens the quick switcher from anywhere (for example the sidebar). */
export function openQuickSwitcher(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export const quickSwitcherHint = actionHint("search.open")!;

/** Typed first, it limits the switcher to commands. */
const COMMAND_PREFIX = ">";
/** Commands shown under page results when the query is not a command query. */
const COMMANDS_WITH_PAGES = 5;

type PageRow = { type: "page"; page: PageMeta; snippet: SearchResult["snippet"] };
type CommandRow = { type: "command"; action: ActionDef & { id: ActionId }; runner: CommandRunner };
type CreateRow = { type: "create"; title: string };
type Row = PageRow | CommandRow | CreateRow;

const GROUP_ICONS: Record<ActionGroup, LucideIcon> = {
  general: Command,
  create: Plus,
  navigation: ArrowRight,
  sidebar: Command,
  databases: Command,
  whiteboard: Command,
  editor: Command,
  panels: Command,
};

const commandActions = (ACTIONS as readonly (ActionDef & { id: ActionId })[]).filter((action) => action.command);

export function QuickSwitcher() {
  const [open, setOpen] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const pages = usePages();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  // Track the pages the user opens.
  useEffect(() => {
    const match = /^\/p\/([^/]+)/.exec(pathname);
    if (match) recordRecentPage(indexScope(), decodeURIComponent(match[1]));
  }, [pathname]);

  // The switcher is always mounted, so it also keeps the stored first lines in step with the titles.
  useEffect(() => prunePreviews(indexScope(), pages), [pages]);

  useEffect(() => {
    const show = () => {
      setOpen(true);
      setFocusTick((n) => n + 1);
    };
    const onKey = (event: KeyboardEvent) => {
      if (!matchesAction(event, "search.open")) return;
      event.preventDefault();
      event.stopPropagation();
      show();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener(OPEN_EVENT, show);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener(OPEN_EVENT, show);
    };
  }, []);

  const close = useCallback(() => setOpen(false), []);
  const state = usePresence(open, MOTION.fast);
  if (!state) return null;
  return <Panel state={state} pages={pages} focusTick={focusTick} onClose={close} />;
}

function Panel({ state, pages, focusTick, onClose }: { state: PresenceState; pages: PageMeta[]; focusTick: number; onClose: () => void }) {
  const t = useTranslation();
  const navigate = useNavigate();
  const { refs, context } = useFloating({ open: state === "open", onOpenChange: (next) => !next && onClose() });
  const { getFloatingProps } = useInteractions([useDismiss(context, { outsidePressEvent: "mousedown" }), useRole(context, { role: "dialog" })]);
  useClosablePanel(state === "open", onClose);
  const runners = useCommandRunners();

  const [query, setQuery] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const requestRef = useRef(0);

  // Focus and select the text on open and whenever the shortcut is pressed again.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusTick]);

  const commandMode = query.trimStart().startsWith(COMMAND_PREFIX);
  const trimmed = commandMode ? "" : query.trim();
  const commandQuery = commandMode ? query.trimStart().slice(COMMAND_PREFIX.length).trim() : query.trim();
  const recents = useMemo<PageRow[]>(() => {
    const byId = new Map(pages.map((p) => [p.id, p]));
    const hidden = hiddenTreeIds(pages);
    return loadRecentPages(indexScope())
      .map((id) => byId.get(id))
      .filter((p): p is PageMeta => !!p && !p.archived && !hidden.has(p.id))
      .slice(0, RECENT_SHOWN)
      .map((page) => ({ type: "page", page, snippet: null }));
    // Recents are read once per open.
  }, []);

  useEffect(() => {
    const request = ++requestRef.current;
    if (!trimmed) {
      setResults(null);
      return;
    }
    const timer = window.setTimeout(() => {
      searchPages(trimmed, pagesRef.current, { includeArchived })
        .then((found) => {
          if (request !== requestRef.current) return;
          setResults(found);
          setActive(0);
        })
        .catch((error: unknown) => {
          console.error("Search failed", error);
          if (request === requestRef.current) setResults([]);
        });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [trimmed, includeArchived]);

  const loading = trimmed !== "" && results === null;
  const pageRows: PageRow[] = commandMode ? [] : trimmed ? (results ?? []).map((r) => ({ type: "page", page: r.page, snippet: r.snippet })) : recents;
  // Commands that do not apply here (for example My tasks outside a teamspace) stay hidden.
  const commandRows = useMemo<CommandRow[]>(() => {
    if (!commandMode && !commandQuery) return [];
    const rows = matchCommands(commandQuery, commandActions, t).flatMap((action): CommandRow[] => {
      const runner = runners[action.id];
      return runner && (runner.available?.() ?? true) ? [{ type: "command", action, runner }] : [];
    });
    return commandMode ? rows : rows.slice(0, COMMANDS_WITH_PAGES);
  }, [commandMode, commandQuery, runners, t]);
  const createRow: CreateRow[] = trimmed && !loading && pageRows.length === 0 ? [{ type: "create", title: trimmed }] : [];
  const rows: Row[] = [...pageRows, ...commandRows, ...createRow];

  useEffect(() => {
    listRef.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, rows]);

  const openRow = (row: Row | undefined) => {
    if (!row) return;
    onClose();
    if (row.type === "command") {
      row.runner.run();
      return;
    }
    if (row.type === "create") {
      createPageAndOpen(navigate, null, row.title);
      return;
    }
    // Archived pages (and what is inside them) have no page route; the Archive lists them for restoring.
    if (inactiveTreeIds(pages).has(row.page.id)) void navigate({ to: "/archive" });
    else void navigate({ to: "/p/$pageId", params: { pageId: row.page.id } });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + rows.length) % rows.length);
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      openRow(rows[active]);
    }
  };

  return (
    <FloatingPortal>
      <FloatingOverlay
        lockScroll
        className={`z-50 flex justify-center px-6 pt-[12vh] backdrop-blur-[2px] ${state === "closing" ? "pointer-events-none" : ""}`}
      >
        <div aria-hidden data-state={state} className="m-backdrop absolute inset-0 bg-black/40" />
        <FloatingFocusManager context={context} initialFocus={inputRef}>
          <div
            ref={refs.setFloating}
            {...getFloatingProps({ onKeyDown })}
            aria-label={t("search.pages")}
            data-state={state}
            className="m-switcher relative flex h-fit max-h-[70vh] w-[640px] max-w-full flex-col overflow-hidden rounded-[14px] border border-line-strong bg-panel text-fg shadow-[0_30px_80px_-30px_rgba(0,0,0,0.7)]"
          >
            <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
              <Search className="size-4 shrink-0 text-faint" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                placeholder={t("search.placeholder")}
                aria-label={t("search.placeholder")}
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent text-[15px] !outline-none placeholder:text-faint"
              />
            </div>

            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5" style={{ maxHeight: "60vh" }}>
              {!trimmed && !commandMode && pageRows.length > 0 && <SectionTitle>{t("search.recent")}</SectionTitle>}
              {!trimmed && !commandMode && rows.length === 0 && <Empty>{t("search.noRecentPages")}</Empty>}
              {commandMode && rows.length === 0 && <Empty>{t("search.noResults")}</Empty>}
              {rows.map((row, i) => {
                const common = { index: i, active: i === active, onHover: () => setActive(i), onOpen: () => openRow(row) };
                if (row.type === "page") return <ResultRow key={row.page.id} row={row} all={pages} {...common} />;
                if (row.type === "create") return <CreateResultRow key="create" title={row.title} {...common} />;
                return (
                  <Fragment key={row.action.id}>
                    {row === commandRows[0] && <SectionTitle spaced={i > 0}>{t("search.commands")}</SectionTitle>}
                    <CommandResultRow action={row.action} {...common} />
                  </Fragment>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-[12px] text-faint">
              <span>
                <Trans messageKey="search.shortcut.move" values={{ key: <Kbd>↑↓</Kbd> }} />
                <span className="mx-1.5">&middot;</span>
                <Trans messageKey="search.shortcut.open" values={{ key: <Kbd>Enter</Kbd> }} />
                <span className="mx-1.5">&middot;</span>
                <Trans messageKey="search.shortcut.close" values={{ key: <Kbd>Esc</Kbd> }} />
              </span>
              <label className="flex cursor-pointer items-center gap-1.5 select-none hover:text-muted">
                <CheckBox checked={includeArchived} onClick={() => setIncludeArchived(!includeArchived)} />
                {t("search.includeArchived")}
              </label>
            </div>
          </div>
        </FloatingFocusManager>
      </FloatingOverlay>
    </FloatingPortal>
  );
}

function SectionTitle({ children, spaced = false }: { children: React.ReactNode; spaced?: boolean }) {
  return (
    <div className={`px-2.5 pb-1.5 text-[11px] font-semibold tracking-wider text-faint uppercase ${spaced ? "mt-1.5 border-t border-line pt-2.5" : "pt-1"}`}>
      {children}
    </div>
  );
}

type RowProps = { index: number; active: boolean; onHover: () => void; onOpen: () => void };

function OptionRow({ index, active, onHover, onOpen, children }: RowProps & { children: React.ReactNode }) {
  return (
    <div
      data-row={index}
      role="option"
      aria-selected={active}
      onMouseMove={onHover}
      onClick={onOpen}
      className={`flex cursor-pointer items-center gap-2.5 rounded-control px-2.5 py-2 ${active ? "bg-panel-2" : ""}`}
    >
      {children}
    </div>
  );
}

function CommandResultRow({ action, ...row }: RowProps & { action: ActionDef & { id: ActionId } }) {
  const t = useTranslation();
  const Icon = action.id === "page.new" ? FilePlus : GROUP_ICONS[action.group];
  const hint = actionHint(action.id);
  return (
    <OptionRow {...row}>
      <span className="grid size-5 shrink-0 place-items-center">
        <Icon className="size-4 text-muted" />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13.5px]">{t(action.labelKey)}</span>
      {hint && <kbd className="shrink-0 font-sans text-[11.5px] tracking-wide text-faint">{hint}</kbd>}
    </OptionRow>
  );
}

function CreateResultRow({ title, ...row }: RowProps & { title: string }) {
  const t = useTranslation();
  return (
    <OptionRow {...row}>
      <span className="grid size-5 shrink-0 place-items-center">
        <FilePlus className="size-4 text-muted" />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13.5px]">{t("search.createPage", { title })}</span>
    </OptionRow>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="px-3 py-8 text-center text-[13px] text-faint">{children}</div>;
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-line bg-panel-2 px-1 py-px font-sans text-[11px] text-muted">{children}</kbd>;
}

function ResultRow({
  row,
  all,
  index,
  active,
  onHover,
  onOpen,
}: RowProps & {
  row: PageRow;
  all: PageMeta[];
}) {
  const t = useTranslation();
  const locale = useLocale();
  const { page, snippet } = row;
  const { label, untitled } = usePageLabel(page);
  const crumbs = useMemo(
    () =>
      ancestorsOf(all, page)
        .map((p) => p.title || t("common.untitled"))
        .join(" / "),
    [all, page, t],
  );

  return (
    <div
      data-row={index}
      role="option"
      aria-selected={active}
      onMouseMove={onHover}
      onClick={onOpen}
      className={`flex cursor-pointer items-start gap-2.5 rounded-control px-2.5 py-2 ${active ? "bg-panel-2" : ""}`}
    >
      <span className="mt-px grid size-5 shrink-0 place-items-center">
        <PageIcon page={page} size={16} className="text-muted" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className={`truncate text-[13.5px] ${untitled ? "text-faint" : ""}`}>{label}</span>
          {page.archived && (
            <span className="shrink-0 rounded-sm border border-line px-1 text-[10.5px] text-faint uppercase">{t("search.archived")}</span>
          )}
          {crumbs && <span className="min-w-0 truncate text-[12px] text-faint">{crumbs}</span>}
          {/* Only synced teamspaces record changes. */}
          {page.updatedAt !== undefined && (
            <span
              data-tooltip={t("pageInfo.edited", { date: new Date(page.updatedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) })}
              className="ml-auto shrink-0 pl-2 text-[12px] text-faint"
            >
              {relativeTime(page.updatedAt, undefined, locale)}
            </span>
          )}
        </div>
        {snippet && <div className="mt-0.5 line-clamp-2 text-[12.5px] text-muted">{renderSnippet(snippet)}</div>}
      </div>
    </div>
  );
}

function renderSnippet(snippet: NonNullable<SearchResult["snippet"]>) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  const ranges = [...snippet.highlights].sort((a, b) => a[0] - b[0]);
  ranges.forEach(([start, end], i) => {
    if (start < cursor) return;
    if (start > cursor) parts.push(<Fragment key={`t${i}`}>{snippet.text.slice(cursor, start)}</Fragment>);
    parts.push(
      <mark key={`m${i}`} className="rounded-sm bg-accent/20 text-fg">
        {snippet.text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  });
  if (cursor < snippet.text.length) parts.push(<Fragment key="tail">{snippet.text.slice(cursor)}</Fragment>);
  return parts;
}

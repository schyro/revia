import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Copy, Eye, Pencil, Plus, Settings2, SquareKanban, Table2, Trash } from "lucide-react";
import {
  addView,
  duplicateView,
  updateView,
  type DatabaseView,
  type PageMeta,
} from "@revia/core";
import { createRowInView, deleteView, filterPrefill, initializeDatabase, queryViewRows, useDatabaseDoc, useDatabaseState, useRows } from "../../lib/database";
import { loadLastView, recordLastView } from "../../lib/last-view";
import { markCreated, MOTION, useLingering } from "../../lib/motion";
import { usePages } from "../../lib/workspace";
import { createRowTemplate, instantiate, rowTemplatesOf } from "../../lib/templates";
import { PageIcon } from "../PageIcon";
import { undoableRows } from "../../lib/undo";
import { MenuItem, MenuLabel, MenuSeparator, Popover } from "../ui/Popover";
import { BoardView } from "./BoardView";
import { RowPeek } from "./RowPeek";
import { TableView } from "./TableView";
import { focusViewFilter, toolbarLabel, ViewFilterMenu } from "./ViewFilterMenu";
import { ViewSettingsPanel } from "./ViewSettingsPanel";
import { ViewSortMenu } from "./ViewSortMenu";
import { useTranslation } from "../../lib/i18n";
import { useFindShortcuts } from "../../lib/find-shortcuts";
import { showError } from "../../lib/toast";

const viewIcon = { board: SquareKanban, table: Table2 };

/** View tabs, toolbar, the active board/table view, and the row side peek. */
export function DatabaseContent({ page }: { page: PageMeta }) {
  const t = useTranslation();
  const doc = useDatabaseDoc(page.id);
  const state = useDatabaseState(doc);
  const allRows = useRows(page.id, state);
  const [activeViewId, setActiveViewId] = useState(() => loadLastView(page.id));
  const selectView = (id: string) => {
    setActiveViewId(id);
    recordLastView(page.id, id);
  };
  // The row peek and the view settings share the right edge; opening one closes the other.
  const [panel, setPanel] = useState<{ kind: "peek"; rowId: string } | { kind: "settings" } | null>(null);
  const peekId = panel?.kind === "peek" ? panel.rowId : null;
  const setPeekId = useCallback((rowId: string) => setPanel({ kind: "peek", rowId }), []);
  const closePanel = useCallback(() => setPanel(null), []);
  // Each panel stays mounted while it slides out.
  const peek = useLingering(peekId, MOTION.base);
  const settings = useLingering(panel?.kind === "settings" ? true : null, MOTION.base);
  const pages = usePages();
  useFindShortcuts((action) => action === "open" && focusViewFilter());

  if (!doc || !state) return null;

  if (state.views.length === 0) {
    return (
      <div className="rounded-card border border-dashed border-line-strong p-10 text-center text-sm text-muted">
        <p>{t("database.view.empty")}</p>
        <div className="mt-3 flex justify-center gap-2">
          <button type="button" onClick={() => initializeDatabase(doc, "kanban")} className="bg-accent-gradient m-press rounded-[10px] px-3 py-1.5 text-[13px] font-semibold text-on-accent">
            {t("database.board.setup")}
          </button>
          <button type="button" onClick={() => initializeDatabase(doc, "empty")} className="rounded-[10px] border border-line-strong px-3 py-1.5 text-[13px] text-fg hover:bg-hover">
            {t("database.view.startEmpty")}
          </button>
        </div>
      </div>
    );
  }

  // The id of a deleted view is kept, so undoing the deletion opens the view again.
  const view = state.views.find((v) => v.id === activeViewId) ?? state.views[0]!;
  const rows = queryViewRows(allRows, state.properties, view);
  // The peeked row stays open even when an edit makes it fall out of the filters. Templates
  // are not in `allRows`, so the peek takes the page and values directly.
  const peekPage = peek.value ? pages.find((p) => p.id === peek.value && p.parentId === page.id) : undefined;
  const templates = rowTemplatesOf(pages, page.id).filter((t) => !t.archived);

  const newRow = () => {
    // The toolbar always opens the new row, in or out of the view.
    setPeekId(markCreated(createRowInView(page.id, doc, view, state.properties, { beforeId: rows[0]?.page.id ?? null }).id));
  };

  const applyTemplate = (templateId: string) => {
    // The row and its values are created before `instantiate` first awaits, so they are
    // recorded; the content copied afterwards goes with the row's page.
    void undoableRows(page.id, doc, () =>
      instantiate(templateId, {
        kind: "row",
        databaseId: page.id,
        doc,
        beforeId: rows[0]?.page.id ?? null,
        defaults: filterPrefill(view, state.properties),
      }),
    )
      .then((id) => setPeekId(markCreated(id)))
      .catch((error: unknown) => {
        console.error("Could not create a row from the template", error);
        showError(t("toast.templateFailed"));
      });
  };

  return (
    <>
      {/* In a narrow window the buttons shrink to icons and the tabs scroll, so New always stays in reach. */}
      <div className="@container mb-4 flex items-center gap-1 border-b border-line">
        <ViewTabs activeId={view.id}>
          {state.views.map((v) => (
            <ViewTab key={v.id} view={v} active={v.id === view.id} onSelect={() => selectView(v.id)} databaseId={page.id} doc={doc} properties={state.properties} canDelete={state.views.length > 1} onDuplicated={selectView} />
          ))}
        </ViewTabs>
        <Popover
          trigger={(props) => (
            <button type="button" {...props} data-tooltip={t("database.view.add")} aria-label={t("database.view.add")} className="mb-1 grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg">
              <Plus className="size-4" />
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuLabel>{t("database.view.add")}</MenuLabel>
              {(["board", "table"] as const).map((type) => {
                const Icon = viewIcon[type];
                return (
                  <MenuItem
                    key={type}
                    onClick={() => {
                      const groupBy = state.properties.find((p) => p.type === "status" || p.type === "select")?.id ?? null;
                      const name = type === "board" ? t("database.board.title") : t("database.table.title");
                      selectView(undoableRows(page.id, doc, () => addView(doc, { name, type, groupBy: type === "board" ? groupBy : null })));
                      close();
                    }}
                  >
                    <Icon className="size-3.5 text-muted" /> {type === "board" ? t("database.board.title") : t("database.table.title")}
                  </MenuItem>
                );
              })}
            </>
          )}
        </Popover>
        <span className="flex-1" />
        <ViewFilterMenu databaseId={page.id} doc={doc} view={view} properties={state.properties} />
        <ViewSortMenu databaseId={page.id} doc={doc} view={view} properties={state.properties} />
        <button
          type="button"
          data-view-settings-toggle
          onClick={() => setPanel((current) => (current?.kind === "settings" ? null : { kind: "settings" }))}
          data-tooltip={view.type === "board" ? t("database.board.settings") : t("database.table.settings")}
          aria-label={view.type === "board" ? t("database.board.settings") : t("database.table.settings")}
          aria-pressed={panel?.kind === "settings"}
          className={`relative mb-1 flex min-h-[27px] shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] whitespace-nowrap hover:bg-hover ${
            panel?.kind === "settings" ? "bg-hover text-fg" : "text-muted hover:text-fg"
          }`}
        >
          <Settings2 className="size-3.5" /> <span className={toolbarLabel}>{t("settings.title")}</span>
        </button>
        {view.hiddenProperties.length > 0 && (
          <button
            type="button"
            onClick={() => undoableRows(page.id, doc, () => updateView(doc, view.id, { hiddenProperties: [] }))}
            data-tooltip={t("database.settings.showHidden", { count: view.hiddenProperties.length })}
            aria-label={t("database.settings.showHidden", { count: view.hiddenProperties.length })}
            data-count={view.hiddenProperties.length}
            // The longest label in most languages, so it gives way before the others; the count stays.
            className="relative mb-1 flex min-h-[27px] shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] whitespace-nowrap text-muted hover:bg-hover hover:text-fg @max-4xl:after:content-[attr(data-count)]"
          >
            <Eye className="size-3.5" />
            <span className="@max-4xl:sr-only">{t("database.settings.showHidden", { count: view.hiddenProperties.length })}</span>
          </button>
        )}
        <div className="bg-accent-gradient mb-1.5 ml-1 flex shrink-0 items-stretch whitespace-nowrap rounded-[9px] text-[13px] font-semibold text-on-accent">
          <button type="button" onClick={newRow} className="m-press flex items-center gap-1 rounded-l-[9px] py-1.5 pr-2 pl-3 hover:bg-black/15 active:bg-black/20">
            <Plus className="size-3.5" /> {t("common.new")}
          </button>
          <Popover
            placement="bottom-end"
            trigger={(props) => (
              <button
                type="button"
                {...props}
                data-tooltip={t("templates.list")}
                aria-label={t("templates.rowList")}
                className="m-press flex items-center rounded-r-[9px] border-l border-on-accent/20 px-1.5 hover:bg-black/15 active:bg-black/20 aria-expanded:bg-black/15"
              >
                <ChevronDown className="size-3.5" />
              </button>
            )}
          >
            {(close) => (
              <div className="w-60">
                <MenuLabel>{t("templates.list")}</MenuLabel>
                {templates.length === 0 && <p className="px-2.5 py-1 text-[12.5px] text-faint">{t("templates.empty")}</p>}
                {templates.map((template) => (
                  <div key={template.id} className="flex items-center gap-0.5">
                    <div className="min-w-0 flex-1">
                      <MenuItem
                        onClick={() => {
                          close();
                          applyTemplate(template.id);
                        }}
                      >
                        <span className="grid size-3.5 place-items-center">
                          <PageIcon page={template} size={14} fallback={false} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{template.title || t("common.untitled")}</span>
                      </MenuItem>
                    </div>
                    <button
                      type="button"
                      data-tooltip={t("templates.edit")}
                      aria-label={t("templates.editNamed", { name: template.title || t("common.untitled") })}
                      onClick={() => {
                        close();
                        setPeekId(template.id);
                      }}
                      className="grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                  </div>
                ))}
                <MenuSeparator />
                <MenuItem
                  onClick={() => {
                    close();
                    setPeekId(createRowTemplate(page.id, doc));
                  }}
                >
                  <Plus className="size-3.5 text-muted" /> {t("templates.new")}
                </MenuItem>
              </div>
            )}
          </Popover>
        </div>
      </div>

      {view.type === "board" ? (
        <BoardView databaseId={page.id} doc={doc} view={view} properties={state.properties} rows={rows} onOpen={setPeekId} peekId={peekId} />
      ) : (
        <TableView key={`${page.id}:${view.id}`} databaseId={page.id} doc={doc} view={view} properties={state.properties} rows={rows} onOpen={setPeekId} peekId={peekId} />
      )}

      {peekPage && (
        <RowPeek
          databaseId={page.id}
          rowId={peekPage.id}
          doc={doc}
          properties={state.properties}
          values={state.rows.get(peekPage.id)?.values ?? {}}
          closing={peek.closing}
          onClose={closePanel}
        />
      )}
      {settings.value && (
        <ViewSettingsPanel databaseId={page.id} doc={doc} view={view} properties={state.properties} closing={settings.closing} onClose={closePanel} />
      )}
    </>
  );
}

/** The view tabs. When they do not fit they scroll sideways, and the active one stays in sight. */
function ViewTabs({ activeId, children }: { activeId: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const reveal = () => {
      const tab = strip.querySelector<HTMLElement>("[data-active-view]");
      if (!tab) return;
      const end = tab.offsetLeft + tab.offsetWidth - strip.clientWidth;
      // Not `scrollIntoView`, which would also scroll the page.
      if (tab.offsetLeft < strip.scrollLeft) strip.scrollLeft = tab.offsetLeft;
      else if (end > strip.scrollLeft) strip.scrollLeft = end;
    };
    // Runs once right away, then whenever the room for the tabs changes.
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [activeId]);

  useEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    // A plain mouse wheel scrolls the tabs too, as their scrollbar is hidden.
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || event.deltaX !== 0 || strip.scrollWidth <= strip.clientWidth) return;
      event.preventDefault();
      strip.scrollLeft += event.deltaY;
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <div ref={ref} className="relative -mb-px flex min-w-0 items-center gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none]!">
      {children}
    </div>
  );
}

function ViewTab({
  databaseId,
  view,
  active,
  onSelect,
  doc,
  properties,
  canDelete,
  onDuplicated,
}: {
  databaseId: string;
  view: DatabaseView;
  active: boolean;
  onSelect: () => void;
  doc: NonNullable<ReturnType<typeof useDatabaseDoc>>;
  properties: { id: string; name: string; type: string }[];
  canDelete: boolean;
  onDuplicated: (id: string) => void;
}) {
  const t = useTranslation();
  const Icon = viewIcon[view.type];
  const tabClass = `flex max-w-60 shrink-0 items-center gap-1.5 border-b-2 px-2.5 pt-1 pb-2 text-[13px] -outline-offset-2 @max-3xl:max-w-36 ${
    active ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg"
  }`;

  if (!active) {
    return (
      <button type="button" onClick={onSelect} data-tooltip={view.name} className={tabClass}>
        <Icon className="size-3.5 shrink-0" /> <span className="truncate">{view.name}</span>
      </button>
    );
  }

  const groupable = properties.filter((p) => p.type === "status" || p.type === "select");
  const record = <T,>(fn: () => T, mergeKey?: string) => undoableRows(databaseId, doc, fn, mergeKey ? { mergeKey } : {});
  return (
    <Popover
      contextMenu
      trigger={(props) => (
        <button type="button" {...props} data-active-view data-tooltip={view.name} className={tabClass}>
          <Icon className="size-3.5 shrink-0" /> <span className="truncate">{view.name}</span>
        </button>
      )}
    >
      {(close) => (
        <div data-app-undo className="w-56">
          <input
            autoFocus
            value={view.name}
            onChange={(e) => record(() => updateView(doc, view.id, { name: e.target.value }), `view-name:${view.id}`)}
            onKeyDown={(e) => e.key === "Enter" && close()}
            aria-label={t("database.view.name")}
            className="mb-1 w-full rounded-[8px] border border-line bg-panel px-2.5 py-1.5 text-[13px] outline-none focus:border-accent"
          />
          {view.type === "board" && (
            <>
              <MenuLabel>{t("database.view.groupBy")}</MenuLabel>
              {groupable.map((p) => (
                <MenuItem
                  key={p.id}
                  active={view.groupBy === p.id}
                  onClick={() => {
                    if (view.groupBy !== p.id) record(() => updateView(doc, view.id, { groupBy: p.id }));
                  }}
                >
                  {p.name}
                </MenuItem>
              ))}
            </>
          )}
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              onDuplicated(record(() => duplicateView(doc, view.id)));
              close();
            }}
          >
            <Copy className="size-3.5 text-muted" /> {t("database.view.duplicate")}
          </MenuItem>
          {canDelete && (
            <>
              <MenuItem
                danger
                onClick={() => {
                  deleteView(databaseId, doc, view);
                  close();
                }}
              >
                <Trash className="size-3.5" /> {t("database.view.delete")}
              </MenuItem>
            </>
          )}
        </div>
      )}
    </Popover>
  );
}

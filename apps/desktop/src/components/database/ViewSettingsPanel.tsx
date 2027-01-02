import { useRef, type CSSProperties } from "react";
import type * as Y from "yjs";
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent, type Modifier } from "@dnd-kit/core";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { CircleCheck, Ellipsis, Eye, EyeOff, GripVertical, X } from "lucide-react";
import { moveOption, updateView, type DatabaseView, type PropertyDefinition, type SelectOption } from "@revia/core";
import { boardCardStyles, useAppearance } from "../../lib/appearance";
import { undoableRows } from "../../lib/undo";
import { MOTION, useReducedMotion } from "../../lib/motion";
import { Segmented } from "../settings/controls";
import { Popover } from "../ui/Popover";
import { useSidePanelDismiss } from "../ui/useSidePanelDismiss";
import { windowControlsInset } from "../WindowControls";
import { colorHex, isOptionType, propertyTypeMeta } from "./meta";
import { AddOptionField, OptionEditMenu } from "./OptionEditMenu";
import { AddPropertyButton, PropertyMenu } from "./PropertyMenu";
import { useTranslation } from "../../lib/i18n";
import { useDragAccessibility } from "./drag-accessibility";

/**
 * Side panel with a view's settings: name, card style, grouping, the board's statuses
 * (add, edit, reorder, delete) and which properties cards and rows show.
 */
export function ViewSettingsPanel({
  databaseId,
  doc,
  view,
  properties,
  closing = false,
  onClose,
}: {
  databaseId: string;
  doc: Y.Doc;
  view: DatabaseView;
  properties: PropertyDefinition[];
  /** True while the panel slides out after closing. */
  closing?: boolean;
  onClose: () => void;
}) {
  const t = useTranslation();
  const asideRef = useRef<HTMLElement>(null);
  // Cards and rows open the peek, which replaces this panel; the toggle button closes it itself.
  useSidePanelDismiss(asideRef, onClose, "[data-peek-opener],[data-view-settings-toggle]");

  const isBoard = view.type === "board";
  const groupable = properties.filter((p) => p.type === "status" || p.type === "select");
  const groupBy = isBoard ? properties.find((p) => p.id === view.groupBy && isOptionType(p.type) && p.type !== "multiSelect") : undefined;
  const hidden = new Set(view.hiddenProperties);
  const update = (patch: Parameters<typeof updateView>[2], mergeKey?: string) =>
    undoableRows(databaseId, doc, () => updateView(doc, view.id, patch), mergeKey ? { mergeKey } : {});
  const toggleHidden = (id: string) =>
    update({
      hiddenProperties: hidden.has(id) ? view.hiddenProperties.filter((h) => h !== id) : [...view.hiddenProperties, id],
    });

  return (
    <aside
      ref={asideRef}
      aria-label={t("database.view.settings")}
      data-state={closing ? "closing" : "open"}
      className="m-peek fixed inset-y-0 right-0 z-40 flex w-[min(380px,90vw)] flex-col border-l border-line-strong bg-panel shadow-[-24px_0_60px_-30px_rgba(0,0,0,0.6)]"
    >
      {/* The panel reaches the window's top edge, so its bar is a drag region that clears the window controls. */}
      <div data-tauri-drag-region className={`flex h-12 shrink-0 items-center gap-2 border-b border-line px-3 ${windowControlsInset}`}>
        <button
          type="button"
          data-tooltip={t("common.close")}
          aria-label={t("common.close")}
          onClick={onClose}
          className="grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg"
        >
          <X className="size-4" />
        </button>
        <span data-tauri-drag-region className="flex-1 text-[13px] font-semibold">
          {isBoard ? t("database.board.settings") : t("database.table.settings")}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pt-4 pb-16">
        <Section title={t("database.view.name")}>
          <input
            data-app-undo
            value={view.name}
            onChange={(e) => update({ name: e.target.value }, `view-name:${view.id}`)}
            aria-label={t("database.view.name")}
            className="w-full rounded-[8px] border border-line bg-panel-2 px-2.5 py-1.5 text-[13px] outline-none focus:border-accent"
          />
        </Section>

        {isBoard && <CardStyleSetting />}

        {isBoard && (
          <Section title={t("database.view.groupBy")}>
            {groupable.length === 0 ? (
              <p className="text-[12.5px] text-faint">{t("database.settings.groupingRequired")}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {groupable.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={view.groupBy === p.id}
                    onClick={() => view.groupBy !== p.id && update({ groupBy: p.id })}
                    className={`rounded-full border px-3 py-1 text-[12.5px] ${
                      view.groupBy === p.id ? "border-accent bg-hover text-fg" : "border-line-strong text-muted hover:bg-hover hover:text-fg"
                    }`}
                  >
                    {p.name || t("common.untitled")}
                  </button>
                ))}
              </div>
            )}
          </Section>
        )}

        {groupBy && (
          <Section title={groupBy.type === "status" ? t("database.status.list") : `${groupBy.name || t("common.untitled")} options`}>
            <OptionList databaseId={databaseId} doc={doc} property={groupBy} />
          </Section>
        )}

        <Section title={isBoard ? t("database.settings.shownOnCards") : t("database.settings.shownInTable")}>
          <div className="flex flex-col gap-0.5">
            {properties.map((property) => {
              const { Icon } = propertyTypeMeta[property.type];
              const grouping = property.id === groupBy?.id;
              const shown = !hidden.has(property.id);
              return (
                <div key={property.id} className="flex items-center gap-1">
                  <PropertyMenu
                    databaseId={databaseId}
                    doc={doc}
                    property={property}
                    trigger={(props) => (
                      <button
                        type="button"
                        {...props}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-[6px] px-1.5 py-1 text-left text-[13px] hover:bg-hover"
                      >
                        <Icon className="size-3.5 shrink-0 text-muted" />
                        <span className={`truncate ${grouping || shown ? "" : "text-faint"}`}>{property.name || t("common.untitled")}</span>
                      </button>
                    )}
                  />
                  {grouping ? (
                    <span className="px-1.5 text-[11.5px] text-faint">{t("database.settings.columns")}</span>
                  ) : (
                    <button
                      type="button"
                      data-tooltip={shown ? t("common.hide") : t("common.show")}
                      aria-label={t(shown ? "database.property.hideNamed" : "database.property.showNamed", { name: property.name || t("common.untitled") })}
                      aria-pressed={shown}
                      onClick={() => toggleHidden(property.id)}
                      className={`grid size-7 place-items-center rounded-md hover:bg-hover ${shown ? "text-fg" : "text-faint"}`}
                    >
                      {shown ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                    </button>
                  )}
                </div>
              );
            })}
            <div className="mt-1 flex items-center gap-2 text-[13px] text-faint">
              <AddPropertyButton databaseId={databaseId} doc={doc} className="grid size-7 place-items-center rounded-[6px] hover:bg-hover hover:text-fg" />
              {t("database.addPropertyHint")}
            </div>
          </div>
        </Section>
      </div>
    </aside>
  );
}

function CardStyleSetting() {
  const t = useTranslation();
  const style = useAppearance((s) => s.boardCardStyle);
  const setStyle = useAppearance((s) => s.setBoardCardStyle);
  return (
    <Section title={t("settings.cardStyle.title")}>
      <Segmented label={t("settings.cardStyle.title")} value={style} options={boardCardStyles.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))} onChange={setStyle} />
      <p className="mt-2 text-[12.5px] text-muted">{t("settings.cardStyle.description")}</p>
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-faint uppercase">{title}</h3>
      {children}
    </section>
  );
}

const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/** Options of the grouping property in board order, reorderable by their grip. */
function OptionList({ databaseId, doc, property }: { databaseId: string; doc: Y.Doc; property: PropertyDefinition }) {
  const dragAccessibility = useDragAccessibility();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const options = property.options ?? [];
  const ids = options.map((o) => o.id);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return;
    const oldIndex = ids.indexOf(String(active.id));
    const newIndex = ids.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;
    const next = arrayMove(ids, oldIndex, newIndex);
    undoableRows(databaseId, doc, () =>
      moveOption(doc, property.id, next[newIndex]!, { afterId: next[newIndex - 1] ?? null, beforeId: next[newIndex + 1] ?? null }),
    );
  };

  return (
    <div className="flex flex-col gap-0.5">
      <DndContext accessibility={dragAccessibility} sensors={sensors} collisionDetection={closestCenter} modifiers={[verticalOnly]} onDragEnd={onDragEnd}>
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          {options.map((option) => (
            <OptionRow key={option.id} databaseId={databaseId} doc={doc} property={property} option={option} />
          ))}
        </SortableContext>
      </DndContext>
      <AddOptionField
        databaseId={databaseId}
        doc={doc}
        property={property}
        className="flex w-full items-center gap-2 rounded-[8px] py-1.5 pr-2 pl-[31px] text-left text-[13px] text-faint hover:bg-hover hover:text-fg"
      />
    </div>
  );
}

function OptionRow({
  databaseId,
  doc,
  property,
  option,
}: {
  databaseId: string;
  doc: Y.Doc;
  property: PropertyDefinition;
  option: SelectOption;
}) {
  const t = useTranslation();
  const reduced = useReducedMotion();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: option.id,
    attributes: { roleDescription: t("database.drag.sortable") },
    transition: reduced ? null : { duration: MOTION.slow, easing: MOTION.easeOut },
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, "--c": colorHex(option.color) } as CSSProperties}
      className={`group flex items-center gap-1 rounded-[8px] ${isDragging ? "relative z-10 bg-panel-2 shadow-[0_8px_24px_-10px_rgba(0,0,0,0.5)]" : ""}`}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        data-tooltip={t("database.drag.instructions")}
        aria-label={t("common.reorderNamed", { name: option.name || t("common.untitled") })}
        className="grid size-6 cursor-grab place-items-center rounded text-faint opacity-0 group-hover:opacity-100 hover:text-fg focus-visible:opacity-100 active:cursor-grabbing"
      >
        <GripVertical className="size-3.5" />
      </button>
      <Popover
        contextMenu
        trigger={(props, open) => (
          <button
            type="button"
            {...props}
            className={`flex min-w-0 flex-1 items-center gap-2 rounded-[8px] px-1.5 py-1.5 text-left text-[13px] hover:bg-hover ${open ? "bg-hover" : ""}`}
          >
            <span className="size-2 shrink-0 rounded-full bg-(--c) shadow-[0_0_8px_var(--c)]" />
            <span className={`truncate ${option.name ? "" : "text-faint"}`}>{option.name || t("common.untitled")}</span>
            {option.complete && (
              <span role="img" aria-label={t("database.option.markComplete")} data-tooltip={t("database.option.markComplete")} className="text-accent">
                <CircleCheck className="size-3.5" />
              </span>
            )}
            <Ellipsis className="ml-auto size-4 shrink-0 text-faint opacity-0 group-hover:opacity-100" />
          </button>
        )}
      >
        {(close) => <OptionEditMenu databaseId={databaseId} doc={doc} property={property} option={option} close={close} />}
      </Popover>
    </div>
  );
}

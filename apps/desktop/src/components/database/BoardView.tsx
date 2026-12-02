import { useState, type CSSProperties, type ReactNode } from "react";
import type * as Y from "yjs";
import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  type SortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Calendar, Ellipsis, Flag, Plus } from "lucide-react";
import {
  moveOption,
  moveRow,
  readValue,
  updateView,
  type DatabaseView,
  type PropertyDefinition,
  type SelectOption,
} from "@revia/core";
import { createRow, filterPrefill, type Row } from "../../lib/database";
import { undoableRows } from "../../lib/undo";
import { Popover } from "../ui/Popover";
import { PageIcon } from "../PageIcon";
import { colorHex, formatDate, isOptionType } from "./meta";
import { AddOptionField, OptionEditMenu } from "./OptionEditMenu";
import { ValueView } from "./PropertyValue";

const NONE = "__none";
const columnKey = (optionId: string) => `col:${optionId}`;

type Column = { key: string; option: SelectOption | undefined; name: string; color: string; rows: Row[] };

/** Column drags only land on columns; card drags keep the corner-based detection. */
const collisionDetection: CollisionDetection = (args) => {
  if (args.active.data.current?.type !== "column") return closestCorners(args);
  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => c.data.current?.type === "column"),
  });
};

export function BoardView({
  databaseId,
  doc,
  view,
  properties,
  rows,
  onOpen,
}: {
  databaseId: string;
  doc: Y.Doc;
  view: DatabaseView;
  properties: PropertyDefinition[];
  rows: Row[];
  onOpen: (rowId: string) => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const groupBy = properties.find((p) => p.id === view.groupBy && isOptionType(p.type) && p.type !== "multiSelect");

  if (!groupBy) {
    const candidates = properties.filter((p) => p.type === "select" || p.type === "status");
    return (
      <div className="grid place-items-center rounded-card border border-dashed border-line-strong p-10 text-center text-sm text-muted">
        <div>
          <p>Choose a select or status property to group cards by.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {candidates.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => updateView(doc, view.id, { groupBy: p.id })}
                className="rounded-full border border-line-strong px-3 py-1 text-[13px] text-fg hover:bg-hover"
              >
                {p.name}
              </button>
            ))}
            {candidates.length === 0 && <span className="text-faint">Add a Select or Status property first.</span>}
          </div>
        </div>
      </div>
    );
  }

  const options = groupBy.options ?? [];
  const valueOf = (row: Row) => readValue(groupBy, row.values[groupBy.id]) as string | undefined;
  const noneRows = rows.filter((row) => valueOf(row) === undefined);
  const columns: Column[] = [
    ...(noneRows.length > 0 || options.length === 0
      ? [{ key: columnKey(NONE), option: undefined, name: `No ${groupBy.name}`, color: "gray", rows: noneRows }]
      : []),
    ...options.map((o) => ({ key: columnKey(o.id), option: o, name: o.name, color: o.color, rows: rows.filter((r) => valueOf(r) === o.id) })),
  ];
  const optionKeys = options.map((o) => columnKey(o.id));
  const columnOfRow = (rowId: string) => columns.find((c) => c.rows.some((r) => r.page.id === rowId));
  const cardProperties = properties.filter((p) => p.id !== groupBy.id && !view.hiddenProperties.includes(p.id));
  const activeRow = rows.find((r) => r.page.id === activeId);
  // While a card is dragged, `over` resolves to the nearest droppable, which is a card whenever
  // the column has any; a column's own `isOver` is then false. Derive the target column from
  // either the column itself or the card under the pointer.
  const dropColumnKey =
    activeRow && overId ? (columns.find((c) => c.key === overId) ?? columnOfRow(overId))?.key ?? null : null;

  const moveColumn = (activeKey: string, overKey: string) => {
    const oldIndex = optionKeys.indexOf(activeKey);
    const newIndex = optionKeys.indexOf(overKey);
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;
    const ids = arrayMove(
      options.map((o) => o.id),
      oldIndex,
      newIndex,
    );
    undoableRows(databaseId, doc, () =>
      moveOption(doc, groupBy.id, ids[newIndex]!, { afterId: ids[newIndex - 1] ?? null, beforeId: ids[newIndex + 1] ?? null }),
    );
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null);
    setOverId(null);
    if (!over) return;
    if (active.data.current?.type === "column") {
      moveColumn(String(active.id), String(over.id));
      return;
    }
    const rowId = String(active.id);
    const from = columnOfRow(rowId);
    const sorted = view.sorts.length > 0;
    const to = columns.find((c) => c.key === over.id) ?? columnOfRow(String(over.id));
    if (!from || !to) return;

    let ids = to.rows.map((r) => r.page.id);
    if (from.key === to.key) {
      // A sorted view has no manual order inside a column.
      if (sorted) return;
      const oldIndex = ids.indexOf(rowId);
      const newIndex = over.id === to.key ? ids.length - 1 : ids.indexOf(String(over.id));
      if (oldIndex === newIndex) return;
      ids = arrayMove(ids, oldIndex, newIndex);
    } else {
      const overIndex = ids.indexOf(String(over.id));
      ids.splice(overIndex >= 0 ? overIndex : ids.length, 0, rowId);
    }
    const index = ids.indexOf(rowId);
    undoableRows(databaseId, doc, () =>
      moveRow(doc, rowId, {
        afterId: ids[index - 1] ?? null,
        beforeId: ids[index + 1] ?? null,
        values: from.key === to.key ? undefined : { [groupBy.id]: to.option?.id },
      }),
    );
  };

  const addCard = (column: Column) => {
    const last = column.rows[column.rows.length - 1];
    const id = undoableRows(databaseId, doc, () =>
      createRow(databaseId, doc, {
        afterId: last?.page.id ?? null,
        values: { ...filterPrefill(view, properties), ...(column.option ? { [groupBy.id]: column.option.id } : {}) },
      }),
    );
    onOpen(id);
  };

  return (
    <>
      {view.sorts.length > 0 && <p className="mb-2 text-[12px] text-faint">Sorted: drag to reorder is off within columns.</p>}
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={({ active }) => setActiveId(String(active.id))}
        onDragOver={({ over }) => setOverId(over ? String(over.id) : null)}
        onDragCancel={() => {
          setActiveId(null);
          setOverId(null);
        }}
        onDragEnd={onDragEnd}
      >
        <div className="flex items-start gap-3.5 overflow-x-auto pb-4">
          <SortableContext items={optionKeys} strategy={horizontalListSortingStrategy}>
            {columns.map((column) => {
              const cards = (
                <SortableContext items={column.rows.map((r) => r.page.id)} strategy={view.sorts.length > 0 ? noShift : verticalListSortingStrategy}>
                  {column.rows.map((row) => (
                    <SortableCard key={row.page.id} row={row} properties={cardProperties} tint={column.option?.color} onOpen={onOpen} />
                  ))}
                </SortableContext>
              );
              return column.option ? (
                <SortableColumn
                  key={column.key}
                  column={column}
                  highlight={dropColumnKey === column.key}
                  onAdd={() => addCard(column)}
                  menu={<ColumnMenu databaseId={databaseId} doc={doc} property={groupBy} option={column.option} />}
                >
                  {cards}
                </SortableColumn>
              ) : (
                <StaticColumn key={column.key} column={column} highlight={dropColumnKey === column.key} onAdd={() => addCard(column)}>
                  {cards}
                </StaticColumn>
              );
            })}
          </SortableContext>
          <div className="w-72 shrink-0">
            <AddOptionField
              databaseId={databaseId}
              doc={doc}
              property={groupBy}
              className="flex w-full items-center gap-1.5 rounded-card border border-dashed border-line-strong px-3 py-2.5 text-[13px] text-faint hover:bg-hover hover:text-fg"
              inputClassName="py-2.5"
            />
          </div>
        </div>
        <DragOverlay dropAnimation={{ duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" }}>
          {activeRow ? <Card row={activeRow} properties={cardProperties} tint={columnOfRow(activeRow.page.id)?.option?.color} lifted /> : null}
        </DragOverlay>
      </DndContext>
    </>
  );
}

const noShift: SortingStrategy = () => null;

/** The "No X" column: a drop target for cards, not reorderable. */
function StaticColumn({
  column,
  highlight,
  onAdd,
  children,
}: {
  column: Column;
  highlight: boolean;
  onAdd: () => void;
  children: ReactNode;
}) {
  const { setNodeRef } = useDroppable({ id: column.key });
  return (
    <ColumnShell column={column} nodeRef={setNodeRef} highlight={highlight} onAdd={onAdd}>
      {children}
    </ColumnShell>
  );
}

/** An option's column: a drop target for cards that is dragged by its header. */
function SortableColumn({
  column,
  highlight,
  menu,
  onAdd,
  children,
}: {
  column: Column;
  highlight: boolean;
  menu: ReactNode;
  onAdd: () => void;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: column.key,
    data: { type: "column" },
  });
  return (
    <ColumnShell
      column={column}
      nodeRef={setNodeRef}
      highlight={highlight}
      onAdd={onAdd}
      menu={menu}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? "relative z-10 shadow-[0_18px_40px_-14px_rgba(0,0,0,0.55)]" : ""}
      handle={{ ref: setActivatorNodeRef, props: { ...attributes, ...listeners } }}
    >
      {children}
    </ColumnShell>
  );
}

function ColumnShell({
  column,
  nodeRef,
  highlight,
  onAdd,
  menu,
  style,
  className = "",
  handle,
  children,
}: {
  column: Column;
  nodeRef: (node: HTMLElement | null) => void;
  highlight: boolean;
  onAdd: () => void;
  menu?: ReactNode;
  style?: CSSProperties;
  className?: string;
  handle?: { ref: (node: HTMLElement | null) => void; props: Record<string, unknown> };
  children: ReactNode;
}) {
  return (
    <section
      ref={nodeRef}
      style={{ ...style, "--c": colorHex(column.color) } as CSSProperties}
      className={`group/column flex w-72 shrink-0 flex-col gap-2 rounded-card border bg-[color-mix(in_srgb,var(--panel)_70%,transparent)] p-2.5 transition-colors ${
        highlight ? "border-[color-mix(in_srgb,var(--c)_55%,transparent)]" : "border-line"
      } [background-image:linear-gradient(180deg,color-mix(in_srgb,var(--c)_7%,transparent),transparent_120px)] ${className}`}
    >
      <header className="flex items-center gap-2 px-1.5 pt-0.5 pb-1 text-[13px] font-semibold">
        {/* Only the title area is the drag handle: the menu renders in a portal, and React
            bubbles its pointer events through the component tree, so a handle around the
            menu would start a column drag from inside it. */}
        <span
          ref={handle?.ref}
          {...handle?.props}
          title={handle ? "Drag to reorder" : undefined}
          className={`flex min-w-0 flex-1 items-center gap-2 self-stretch ${handle ? "cursor-grab active:cursor-grabbing" : ""}`}
        >
          <span className="size-2 shrink-0 rounded-full bg-(--c) shadow-[0_0_10px_var(--c)]" />
          <span className="truncate">{column.name || "Untitled"}</span>
          <span className="text-xs font-medium text-faint">{column.rows.length}</span>
        </span>
        <span className="flex shrink-0 items-center">
          {menu}
          <button
            type="button"
            onClick={onAdd}
            title="New card"
            aria-label={`New card in ${column.name}`}
            className="grid size-6 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
          >
            <Plus className="size-4" />
          </button>
        </span>
      </header>
      {children}
      <button
        type="button"
        onClick={onAdd}
        className="flex items-center gap-1.5 rounded-[10px] px-2 py-1.5 text-left text-[13px] text-faint hover:bg-hover hover:text-fg"
      >
        <Plus className="size-3.5" /> New
      </button>
    </section>
  );
}

/** The "⋯" button in an option column's header: rename, color, done, delete. */
function ColumnMenu({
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
  return (
    <Popover
      trigger={(props, open) => (
        <button
          type="button"
          {...props}
          title={`Edit ${property.type === "status" ? "status" : "option"}`}
          aria-label={`Edit ${option.name || "Untitled"}`}
          className={`grid size-6 place-items-center rounded-md text-faint group-hover/column:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100 ${
            open ? "bg-hover text-fg opacity-100" : "opacity-0"
          }`}
        >
          <Ellipsis className="size-4" />
        </button>
      )}
    >
      {(close) => <OptionEditMenu databaseId={databaseId} doc={doc} property={property} option={option} close={close} />}
    </Popover>
  );
}

function SortableCard({
  row,
  properties,
  tint,
  onOpen,
}: {
  row: Row;
  properties: PropertyDefinition[];
  tint?: string;
  onOpen: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.page.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? "opacity-30" : ""}
      {...attributes}
      {...listeners}
      data-peek-opener
      onClick={() => onOpen(row.page.id)}
    >
      <Card row={row} properties={properties} tint={tint} />
    </div>
  );
}

/** Property types shown in a card's footer instead of its chip row. */
const FOOTER_TYPES = new Set<PropertyDefinition["type"]>(["select", "status", "date", "person"]);

/**
 * A board card: title, a chip row (tags and other values), and a footer separated by a
 * hairline with select/status values, dates and, on the right, people.
 */
function Card({ row, properties, tint, lifted }: { row: Row; properties: PropertyDefinition[]; tint?: string; lifted?: boolean }) {
  const shown = properties.filter((p) => readValue(p, row.values[p.id]) !== undefined);
  const chips = shown.filter((p) => !FOOTER_TYPES.has(p.type));
  const meta = shown.filter((p) => FOOTER_TYPES.has(p.type) && p.type !== "person");
  const people = shown.filter((p) => p.type === "person");
  return (
    <article
      // A light tint of the column's option color over the neutral card background; it mixes
      // with --panel-2, so it adapts to every theme.
      style={tint ? ({ "--c": colorHex(tint) } as CSSProperties) : undefined}
      className={`cursor-pointer rounded-[10px] border border-line px-3 py-2.5 transition-colors hover:border-line-strong ${
        tint ? "bg-[color-mix(in_srgb,var(--c)_10%,var(--panel-2))]" : "bg-panel-2"
      } ${
        lifted ? "rotate-[1.5deg] border-line-strong shadow-[0_18px_40px_-14px_rgba(0,0,0,0.55)]" : ""
      }`}
    >
      <div className="flex items-start gap-1.5 text-[13.5px] leading-snug font-medium">
        <PageIcon page={row.page} size={16} fallback={false} className="mt-px" />
        <span className={row.page.title ? "" : "text-faint"}>{row.page.title || "Untitled"}</span>
      </div>
      {chips.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {chips.map((p) => (
            <ValueView key={p.id} property={p} raw={row.values[p.id]} />
          ))}
        </div>
      )}
      {(meta.length > 0 || people.length > 0) && (
        <div className="mt-2.5 flex items-center gap-3 border-t border-line pt-2">
          {meta.map((p) => (
            <CardMeta key={p.id} property={p} raw={row.values[p.id]} />
          ))}
          {people.length > 0 && (
            <span className="ml-auto flex items-center gap-1.5">
              {people.map((p) => (
                <ValueView key={p.id} property={p} raw={row.values[p.id]} />
              ))}
            </span>
          )}
        </div>
      )}
    </article>
  );
}

/** A footer value: select as a tinted flag, status as a dot, date with a calendar icon. */
function CardMeta({ property, raw }: { property: PropertyDefinition; raw: unknown }) {
  const value = readValue(property, raw);
  if (property.type === "date") {
    return (
      <span className="inline-flex min-w-0 items-center gap-1 text-[12.5px] text-muted">
        <Calendar className="size-3.5 shrink-0" />
        <span className="truncate">{formatDate(value as string)}</span>
      </span>
    );
  }
  const option = property.options?.find((o) => o.id === value);
  if (!option) return null;
  return (
    <span
      style={{ "--c": colorHex(option.color) } as CSSProperties}
      className="inline-flex min-w-0 items-center gap-1 text-[12px] font-medium text-[color-mix(in_srgb,var(--c)_70%,var(--text))]"
    >
      {property.type === "status" ? <span className="size-1.5 shrink-0 rounded-full bg-(--c)" /> : <Flag className="size-3.5 shrink-0" />}
      <span className="truncate">{option.name}</span>
    </span>
  );
}

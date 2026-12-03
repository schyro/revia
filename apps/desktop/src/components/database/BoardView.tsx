import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref, type RefObject } from "react";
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
  type DragMoveEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
  type SortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Calendar, Ellipsis, Flag, Plus } from "lucide-react";
import {
  moveOption,
  moveRow,
  readValue,
  updateOption,
  updatePage,
  updateView,
  type DatabaseView,
  type PropertyDefinition,
  type SelectOption,
} from "@revia/core";
import { createRow, filterPrefill, queryViewRows, type Row } from "../../lib/database";
import { MOTION, markCreated, reducedMotion, useGrowIn, useReducedMotion } from "../../lib/motion";
import { undoableRows } from "../../lib/undo";
import { workspaceDoc } from "../../lib/workspace";
import { openContextMenu, Popover, type PopoverHandle } from "../ui/Popover";
import { PageIcon } from "../PageIcon";
import { RenameInput } from "../PageTree";
import { CardMenu } from "./CardMenu";
import { colorHex, formatDate, isOptionType } from "./meta";
import { OptionEditMenu } from "./OptionEditMenu";
import { ValueView } from "./PropertyValue";

const NONE = "__none";
const columnKey = (optionId: string) => `col:${optionId}`;

type Column = { key: string; option: SelectOption | undefined; name: string; color: string; rows: Row[] };

/** Where the dragged card would land: a column and an index among that column's other cards. */
type DropTarget = { columnKey: string; index: number };

/**
 * Reads the drop target under the pointer from the rendered board: the horizontally nearest
 * column, then the number of its cards whose middle is above the pointer. The dragged card's
 * placeholder is skipped, and inserting it only pushes cards further from the pointer, so the
 * result does not flicker.
 */
function dropTargetAt(board: HTMLElement, point: { x: number; y: number }, activeId: string): DropTarget | null {
  let nearest: HTMLElement | null = null;
  let distance = Infinity;
  for (const column of board.querySelectorAll<HTMLElement>("[data-board-column]")) {
    const { left, right } = column.getBoundingClientRect();
    const d = Math.max(left - point.x, point.x - right, 0);
    if (d < distance) {
      nearest = column;
      distance = d;
    }
  }
  if (!nearest) return null;
  let index = 0;
  for (const card of nearest.querySelectorAll<HTMLElement>("[data-board-card]")) {
    if (card.dataset.boardCard === activeId) continue;
    const { top, height } = card.getBoundingClientRect();
    // Measure where the card is laid out, not where a running slide animation draws it.
    const { m42: slide } = new DOMMatrix(getComputedStyle(card).transform);
    if (point.y > top - slide + height / 2) index++;
  }
  return { columnKey: nearest.dataset.boardColumn!, index };
}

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
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const reduced = useReducedMotion();
  useCardSlides(boardRef, rows.some((r) => r.page.id === activeId) ? activeId : null);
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
  /** The index the card will really take: sorted views ignore where the pointer is. */
  const resolveTarget = (target: DropTarget, row: Row): DropTarget => {
    if (view.sorts.length === 0) return target;
    const column = columns.find((c) => c.key === target.columnKey)!;
    let index = column.rows.findIndex((r) => r.page.id === row.page.id);
    if (index < 0) {
      const moved = { ...row, values: { ...row.values, [groupBy.id]: column.option?.id } };
      index = queryViewRows([...column.rows, moved], properties, view).findIndex((r) => r.page.id === row.page.id);
    }
    return { columnKey: target.columnKey, index: index < 0 ? column.rows.length : index };
  };

  const onDragMove = ({ active }: DragMoveEvent) => {
    if (active.data.current?.type === "column" || !boardRef.current) return;
    const row = rows.find((r) => r.page.id === active.id);
    const found = row && dropTargetAt(boardRef.current, pointer.current, row.page.id);
    if (!row || !found) return;
    const next = resolveTarget(found, row);
    setDropTarget((prev) => (prev?.columnKey === next.columnKey && prev.index === next.index ? prev : next));
  };

  /** A column's cards as shown: during a card drag, the dragged card sits at the drop target. */
  const shownRows = (column: Column): Row[] => {
    if (!activeRow || !dropTarget) return column.rows;
    const others = column.rows.filter((r) => r !== activeRow);
    if (column.key === dropTarget.columnKey) others.splice(dropTarget.index, 0, activeRow);
    return others;
  };

  const endDrag = () => {
    setActiveId(null);
    setDropTarget(null);
  };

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
    endDrag();
    if (active.data.current?.type === "column") {
      if (over) moveColumn(String(active.id), String(over.id));
      return;
    }
    const rowId = String(active.id);
    const from = columnOfRow(rowId);
    const to = columns.find((c) => c.key === dropTarget?.columnKey);
    if (!from || !to || !dropTarget) return;

    const ids = to.rows.map((r) => r.page.id).filter((id) => id !== rowId);
    ids.splice(dropTarget.index, 0, rowId);
    const index = ids.indexOf(rowId);
    // Dropped where it started (always the case within a column of a sorted view).
    if (from.key === to.key && from.rows[index]?.page.id === rowId) return;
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
    const id = markCreated(
      undoableRows(databaseId, doc, () =>
        createRow(databaseId, doc, {
          afterId: last?.page.id ?? null,
          values: { ...filterPrefill(view, properties), ...(column.option ? { [groupBy.id]: column.option.id } : {}) },
        }),
      ),
    );
    onOpen(id);
  };

  return (
    <>
      {view.sorts.length > 0 && <p className="mb-2 text-[12px] text-faint">Sorted: drag to reorder is off within columns.</p>}
      <DndContext
        sensors={sensors}
        collisionDetection={(args) => {
          if (args.pointerCoordinates) pointer.current = args.pointerCoordinates;
          return collisionDetection(args);
        }}
        onDragStart={({ active }) => setActiveId(String(active.id))}
        onDragMove={onDragMove}
        onDragCancel={endDrag}
        onDragEnd={onDragEnd}
      >
        <div ref={boardRef} className="flex items-start gap-3.5 overflow-x-auto pb-4">
          <SortableContext items={optionKeys} strategy={horizontalListSortingStrategy}>
            {columns.map((column) => {
              const shown = shownRows(column);
              // Cards make room by being rendered in preview order, so no sorting transforms.
              const cards = (
                <SortableContext items={shown.map((r) => r.page.id)} strategy={noShift}>
                  {shown.map((row) => (
                    <SortableCard
                      key={row.page.id}
                      databaseId={databaseId}
                      doc={doc}
                      groupBy={groupBy}
                      row={row}
                      properties={cardProperties}
                      tint={column.option?.color}
                      onOpen={onOpen}
                    />
                  ))}
                </SortableContext>
              );
              const option = column.option;
              return option ? (
                <SortableColumn
                  key={column.key}
                  column={column}
                  count={shown.length}
                  highlight={dropTarget?.columnKey === column.key}
                  onAdd={() => addCard(column)}
                  menu={(handleRef) => <ColumnMenu handleRef={handleRef} databaseId={databaseId} doc={doc} property={groupBy} option={option} />}
                  onRename={(name) => {
                    const next = name.trim();
                    if (next !== option.name) undoableRows(databaseId, doc, () => updateOption(doc, groupBy.id, option.id, { name: next }));
                  }}
                >
                  {cards}
                </SortableColumn>
              ) : (
                <StaticColumn key={column.key} column={column} count={shown.length} highlight={dropTarget?.columnKey === column.key} onAdd={() => addCard(column)}>
                  {cards}
                </StaticColumn>
              );
            })}
          </SortableContext>
        </div>
        <DragOverlay dropAnimation={reduced ? null : { duration: 180, easing: MOTION.easeOut }}>
          {activeRow ? <Card row={activeRow} properties={cardProperties} tint={columnOfRow(activeRow.page.id)?.option?.color} lifted /> : null}
        </DragOverlay>
      </DndContext>
    </>
  );
}

const noShift: SortingStrategy = () => null;

/**
 * While a card is dragged, the other cards jump to their new place in preview order; this
 * slides them there from where they were (FLIP, 200ms, transform only). Positions are
 * relative to the board's content, so auto-scrolling during the drag moves nothing, and they
 * leave out a running slide, which `dropTargetAt` also subtracts.
 */
function useCardSlides(boardRef: RefObject<HTMLDivElement | null>, draggedCardId: string | null) {
  const layout = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const origin = board.getBoundingClientRect();
    const next = new Map<string, { x: number; y: number }>();
    for (const card of board.querySelectorAll<HTMLElement>("[data-board-card]")) {
      const id = card.dataset.boardCard!;
      const rect = card.getBoundingClientRect();
      const slide = new DOMMatrix(getComputedStyle(card).transform);
      const x = rect.left - origin.left + board.scrollLeft - slide.m41;
      const y = rect.top - origin.top + board.scrollTop - slide.m42;
      next.set(id, { x, y });
      const before = layout.current.get(id);
      if (!draggedCardId || id === draggedCardId || !before || reducedMotion()) continue;
      // Where the card is drawn now, relative to its new place.
      const dx = before.x - x + slide.m41;
      const dy = before.y - y + slide.m42;
      if (Math.abs(before.x - x) < 0.5 && Math.abs(before.y - y) < 0.5) continue;
      for (const running of card.getAnimations()) if (running.id === "card-slide") running.cancel();
      const animation = card.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], {
        duration: MOTION.slow,
        easing: MOTION.easeOut,
      });
      animation.id = "card-slide";
    }
    layout.current = next;
  });
}

/** The "No X" column: a drop target for cards, not reorderable. */
function StaticColumn({
  column,
  count,
  highlight,
  onAdd,
  children,
}: {
  column: Column;
  count: number;
  highlight: boolean;
  onAdd: () => void;
  children: ReactNode;
}) {
  const { setNodeRef } = useDroppable({ id: column.key });
  return (
    <ColumnShell column={column} count={count} nodeRef={setNodeRef} highlight={highlight} onAdd={onAdd}>
      {children}
    </ColumnShell>
  );
}

/** An option's column: a drop target for cards that is dragged by its header. */
function SortableColumn({
  column,
  count,
  highlight,
  menu,
  onAdd,
  onRename,
  children,
}: {
  column: Column;
  count: number;
  highlight: boolean;
  menu: (handleRef: RefObject<PopoverHandle | null>) => ReactNode;
  onAdd: () => void;
  onRename: (name: string) => void;
  children: ReactNode;
}) {
  const menuHandle = useRef<PopoverHandle>(null);
  const reduced = useReducedMotion();
  const [renaming, setRenaming] = useState(false);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: column.key,
    data: { type: "column" },
    disabled: renaming,
    transition: reduced ? null : { duration: MOTION.slow, easing: MOTION.easeOut },
  });
  return (
    <ColumnShell
      column={column}
      count={count}
      nodeRef={setNodeRef}
      highlight={highlight}
      onAdd={onAdd}
      menu={renaming ? undefined : menu(menuHandle)}
      menuHandle={renaming ? undefined : menuHandle}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? "relative z-10 shadow-[0_18px_40px_-14px_rgba(0,0,0,0.55)]" : ""}
      handle={{ ref: setActivatorNodeRef, props: renaming ? {} : { ...attributes, ...listeners } }}
      titleEditor={
        renaming ? (
          <RenameInput
            initial={column.name}
            onDone={(name) => {
              setRenaming(false);
              onRename(name);
            }}
            onCancel={() => setRenaming(false)}
          />
        ) : undefined
      }
      onTitleDoubleClick={() => setRenaming(true)}
    >
      {children}
    </ColumnShell>
  );
}

function ColumnShell({
  column,
  count,
  nodeRef,
  highlight,
  onAdd,
  menu,
  menuHandle,
  style,
  className = "",
  handle,
  titleEditor,
  onTitleDoubleClick,
  children,
}: {
  column: Column;
  count: number;
  nodeRef: (node: HTMLElement | null) => void;
  highlight: boolean;
  onAdd: () => void;
  menu?: ReactNode;
  /** The menu's popover handle; a right-click on the header opens the menu at the cursor. */
  menuHandle?: RefObject<PopoverHandle | null>;
  style?: CSSProperties;
  className?: string;
  handle?: { ref: (node: HTMLElement | null) => void; props: Record<string, unknown> };
  /** Replaces the column name while it is renamed in place. */
  titleEditor?: ReactNode;
  /** A double-click on the name starts renaming the column. */
  onTitleDoubleClick?: () => void;
  children: ReactNode;
}) {
  return (
    <section
      ref={nodeRef}
      data-board-column={column.key}
      style={{ ...style, "--c": colorHex(column.color) } as CSSProperties}
      className={`group/column flex w-72 shrink-0 flex-col gap-2 rounded-card border bg-[color-mix(in_srgb,var(--panel)_70%,transparent)] p-2.5 transition-colors ${
        highlight ? "border-[color-mix(in_srgb,var(--c)_55%,transparent)]" : "border-line"
      } [background-image:linear-gradient(180deg,color-mix(in_srgb,var(--c)_7%,transparent),transparent_120px)] ${className}`}
    >
      <header
        onContextMenu={menuHandle ? openContextMenu(menuHandle) : undefined}
        className="flex items-center gap-2 px-1.5 pt-0.5 pb-1 text-[13px] font-semibold"
      >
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
          {titleEditor ?? (
            <span className="truncate" onDoubleClick={onTitleDoubleClick}>
              {column.name || "Untitled"}
            </span>
          )}
          <span className="text-xs font-medium text-faint">{count}</span>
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
  handleRef,
  databaseId,
  doc,
  property,
  option,
}: {
  handleRef: Ref<PopoverHandle>;
  databaseId: string;
  doc: Y.Doc;
  property: PropertyDefinition;
  option: SelectOption;
}) {
  return (
    <Popover
      handleRef={handleRef}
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
  databaseId,
  doc,
  groupBy,
  row,
  properties,
  tint,
  onOpen,
}: {
  databaseId: string;
  doc: Y.Doc;
  groupBy: PropertyDefinition;
  row: Row;
  properties: PropertyDefinition[];
  tint?: string;
  onOpen: (id: string) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const menuHandle = useRef<PopoverHandle>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  useGrowIn(row.page.id, cardRef);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: row.page.id,
    disabled: renaming,
  });

  const rename = (title: string) => {
    setRenaming(false);
    const next = title.trim();
    if (next !== row.page.title) undoableRows(databaseId, doc, () => updatePage(workspaceDoc, row.page.id, { title: next }));
  };

  return (
    <div
      ref={(node) => {
        setNodeRef(node);
        cardRef.current = node;
      }}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      // While dragged, this is the preview of where the card will land.
      className={`group/card relative ${
        isDragging ? "rounded-[10px] outline-1 outline-dashed outline-[color-mix(in_srgb,var(--c)_70%,transparent)] *:opacity-40" : ""
      }`}
      data-board-card={row.page.id}
      data-motion-item={row.page.id}
      onContextMenu={openContextMenu(menuHandle)}
    >
      {/* The menu stays outside this element: it renders in a portal, and React bubbles its
          events through the component tree, which would start a drag or open the peek. */}
      <div
        ref={setActivatorNodeRef}
        {...(renaming ? {} : { ...attributes, ...listeners })}
        data-peek-opener
        onClick={() => {
          if (!renaming) onOpen(row.page.id);
        }}
      >
        <Card
          row={row}
          properties={properties}
          tint={tint}
          titleEditor={
            renaming ? <RenameInput initial={row.page.title} onDone={rename} onCancel={() => setRenaming(false)} /> : undefined
          }
          onTitleDoubleClick={() => setRenaming(true)}
        />
      </div>
      {!renaming && (
        <CardMenu
          handleRef={menuHandle}
          databaseId={databaseId}
          doc={doc}
          groupBy={groupBy}
          row={row}
          onOpen={onOpen}
          onRename={() => setRenaming(true)}
        />
      )}
    </div>
  );
}

/** Property types shown in a card's footer instead of its chip row. */
const FOOTER_TYPES = new Set<PropertyDefinition["type"]>(["select", "status", "date", "person"]);

/**
 * A board card: title, a chip row (tags and other values), and a footer separated by a
 * hairline with select/status values, dates and, on the right, people.
 */
function Card({
  row,
  properties,
  tint,
  lifted,
  titleEditor,
  onTitleDoubleClick,
}: {
  row: Row;
  properties: PropertyDefinition[];
  tint?: string;
  lifted?: boolean;
  /** Replaces the title while the card is renamed in place. */
  titleEditor?: ReactNode;
  /** A double-click on the title starts renaming the card. */
  onTitleDoubleClick?: () => void;
}) {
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
        lifted ? "m-lifted border-line-strong" : ""
      }`}
    >
      <div className="flex items-start gap-1.5 pr-6 text-[13.5px] leading-snug font-medium">
        <PageIcon page={row.page} size={16} fallback={false} className="mt-px" />
        {titleEditor ?? (
          <span className={row.page.title ? "" : "text-faint"} onDoubleClick={onTitleDoubleClick}>
            {row.page.title || "Untitled"}
          </span>
        )}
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

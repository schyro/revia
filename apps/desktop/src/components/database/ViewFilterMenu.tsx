import type { ReactNode } from "react";
import type * as Y from "yjs";
import { ListFilter, Plus, X } from "lucide-react";
import {
  filterOps,
  TITLE_PROPERTY,
  updateView,
  type DatabaseView,
  type PropertyDefinition,
  type ViewFilter,
} from "@revia/core";
import { memberAvatar, useMembers } from "../../lib/members";
import { undoableRows } from "../../lib/undo";
import { Avatar } from "../SyncBadge";
import { DatePicker } from "../ui/DatePicker";
import { Popover } from "../ui/Popover";
import { OptionChip } from "./OptionChip";
import { isMessageKey, useTranslation, type Translate } from "../../lib/i18n";

/** Opens the view's filter menu and focuses its first filter value, for Mod+F. */
export function focusViewFilter(): boolean {
  const trigger = document.querySelector<HTMLElement>("[data-view-filter-trigger]");
  if (!trigger) return false;
  if (trigger.getAttribute("aria-expanded") !== "true") trigger.click();
  focusFilterValue(10);
  return true;
}

/** Waits for the menu to mount, then one more frame so its own initial focus comes first. */
function focusFilterValue(framesLeft: number) {
  requestAnimationFrame(() => {
    const menu = document.querySelector("[data-view-filter-menu]");
    if (!menu) {
      if (framesLeft > 0) focusFilterValue(framesLeft - 1);
      return;
    }
    requestAnimationFrame(() =>
      (menu.querySelector<HTMLElement>("input") ?? menu.querySelector<HTMLElement>("[data-view-filter-add]"))?.focus(),
    );
  });
}

/** Native select styled like the other inputs in the view menus. */
export function MiniSelect({
  value,
  onChange,
  label,
  className = "",
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <select
      value={value}
      aria-label={label}
      onChange={(e) => onChange(e.target.value)}
      className={`min-w-0 rounded-[8px] border border-line bg-panel px-2 py-1.5 text-[13px] outline-none focus:border-accent ${className}`}
    >
      {children}
    </select>
  );
}

/** Hides a toolbar label when the database is narrow. Screen readers and tooltips still get it. */
export const toolbarLabel = "@max-3xl:sr-only";

/** Toolbar button that shows a count in the accent color when active. */
export function ToolbarCount({
  label,
  count,
  icon,
  props,
}: {
  label: string;
  count: number;
  icon: ReactNode;
  props: Record<string, unknown>;
}) {
  return (
    <button
      type="button"
      {...props}
      data-tooltip={label}
      className={`relative mb-1 flex min-h-[27px] shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] whitespace-nowrap hover:bg-hover ${
        count > 0 ? "text-accent" : "text-muted hover:text-fg"
      }`}
    >
      {icon} <span className={toolbarLabel}>{label}</span>
      {count > 0 && <span className="font-semibold">{count}</span>}
    </button>
  );
}

type Target = { id: string; name: string; type: PropertyDefinition["type"] | "title"; property?: PropertyDefinition };

function targetsOf(properties: PropertyDefinition[], t: Translate): Target[] {
  return [
    { id: TITLE_PROPERTY, name: t("common.title"), type: "title" },
    ...properties.map((p) => ({ id: p.id, name: p.name || t("common.untitled"), type: p.type, property: p })),
  ];
}

export function ViewFilterMenu({
  databaseId,
  doc,
  view,
  properties,
}: {
  databaseId: string;
  doc: Y.Doc;
  view: DatabaseView;
  properties: PropertyDefinition[];
}) {
  const t = useTranslation();
  const targets = targetsOf(properties, t);
  const write = (filters: ViewFilter[], mergeKey?: string) =>
    undoableRows(databaseId, doc, () => updateView(doc, view.id, { filters }), mergeKey ? { mergeKey } : {});
  const patch = (id: string, change: Partial<ViewFilter>, mergeKey?: string) =>
    write(view.filters.map((f) => (f.id === id ? { ...f, ...change } : f)), mergeKey);

  const add = () => {
    const first = targets[0]!;
    write([...view.filters, { id: crypto.randomUUID(), propertyId: first.id, op: filterOps(first.type)[0]!.op }]);
  };

  return (
    <Popover
      placement="bottom-end"
      trigger={(props) => (
        <ToolbarCount label={t("database.filter.title")} count={view.filters.length} icon={<ListFilter className="size-3.5" />} props={{ ...props, "data-view-filter-trigger": "" }} />
      )}
    >
      {() => (
        <div data-view-filter-menu data-app-undo className="w-[400px] p-1">
          {view.filters.length === 0 && (
            <p className="px-2 py-1.5 text-[12.5px] text-faint">{t("database.filter.empty")}</p>
          )}
          {view.filters.map((filter) => {
            const target = targets.find((t) => t.id === filter.propertyId);
            const ops = target ? filterOps(target.type) : [];
            const op = ops.find((o) => o.op === filter.op);
            return (
              <div key={filter.id} className="mb-1 rounded-[8px] border border-line p-1.5">
                <div className="flex items-center gap-1.5">
                  <MiniSelect
                    label={t("database.filter.property")}
                    className="flex-1"
                    value={target ? target.id : ""}
                    onChange={(id) => {
                      const next = targets.find((t) => t.id === id)!;
                      patch(filter.id, { propertyId: id, op: filterOps(next.type)[0]!.op, value: undefined });
                    }}
                  >
                    {!target && <option value="">{t("database.property.deleted")}</option>}
                    {targets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </MiniSelect>
                  <MiniSelect
                    label={t("database.filter.operator")}
                    className="flex-1"
                    value={op ? op.op : ""}
                    onChange={(value) =>
                      patch(filter.id, {
                        op: value,
                        ...(ops.find((o) => o.op === value)?.needsValue ? {} : { value: undefined }),
                      })
                    }
                  >
                    {!op && <option value="">{filter.op}</option>}
                    {ops.map(({ op, label }) => {
                      const key = `database.filter.operator.${op}`;
                      return <option key={op} value={op}>{isMessageKey(key) ? t(key) : label}</option>;
                    })}
                  </MiniSelect>
                  <button
                    type="button"
                    data-tooltip={t("database.filter.remove")}
                    aria-label={t("database.filter.remove")}
                    onClick={() => write(view.filters.filter((f) => f.id !== filter.id))}
                    className="grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-hover hover:text-danger"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
                {target && op?.needsValue && (
                  <div className="mt-1.5">
                    <FilterValue
                      target={target}
                      value={filter.value}
                      onChange={(value) => patch(filter.id, { value })}
                      onType={(value) => patch(filter.id, { value }, `filter:${filter.id}`)}
                    />
                  </div>
                )}
              </div>
            );
          })}
          <button
            type="button"
            data-view-filter-add
            onClick={add}
            className="flex w-full items-center gap-1.5 rounded-[8px] px-2 py-1.5 text-left text-[13px] text-muted hover:bg-hover hover:text-fg"
          >
            <Plus className="size-3.5" /> {t("database.filter.add")}
          </button>
        </div>
      )}
    </Popover>
  );
}

const inputClass =
  "w-full rounded-[8px] border border-line bg-panel px-2.5 py-1.5 text-[13px] outline-none placeholder:text-faint focus:border-accent";

function toggled(list: unknown, id: string): string[] {
  const current = Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : [];
  return current.includes(id) ? current.filter((v) => v !== id) : [...current, id];
}

function Choice({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-[8px] border px-1 py-0.5 text-[12.5px] ${
        selected ? "border-accent bg-hover" : "border-transparent hover:bg-hover"
      }`}
    >
      {children}
    </button>
  );
}

function FilterValue({
  target,
  value,
  onChange,
  onType,
}: {
  target: Target;
  value: unknown;
  onChange: (value: unknown) => void;
  /** Like `onChange`, for typing in a field, which undoes as a whole. */
  onType: (value: unknown) => void;
}) {
  const t = useTranslation();
  const members = useMembers();
  const { type, property } = target;

  if (type === "title" || type === "text" || type === "url") {
    return (
      <input
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onType(e.target.value)}
        placeholder={t("common.value")}
        aria-label={t("database.filter.value")}
        className={inputClass}
      />
    );
  }
  if (type === "number") {
    return (
      <input
        type="number"
        value={typeof value === "number" ? value : ""}
        onChange={(e) => onType(e.target.value === "" ? undefined : Number(e.target.value))}
        placeholder={t("common.value")}
        aria-label={t("database.filter.value")}
        className={inputClass}
      />
    );
  }
  if (type === "select" || type === "status" || type === "multiSelect") {
    const options = property?.options ?? [];
    if (options.length === 0) return <p className="px-1 text-[12.5px] text-faint">{t("database.filter.noOptions")}</p>;
    const selected = Array.isArray(value) ? value : [];
    return (
      <div className="flex flex-wrap gap-1">
        {options.map((o) => (
          <Choice key={o.id} selected={selected.includes(o.id)} onClick={() => onChange(toggled(value, o.id))}>
            <OptionChip color={o.color} dot={type === "status"}>
              {o.name}
            </OptionChip>
          </Choice>
        ))}
      </div>
    );
  }
  if (type === "person") {
    const selected = Array.isArray(value) ? value : [];
    return (
      <div className="flex flex-wrap gap-1">
        <Choice selected={selected.includes("me")} onClick={() => onChange(toggled(value, "me"))}>
          <span className="px-1 font-medium">{t("common.me")}</span>
        </Choice>
        {members.map((m) => {
          const id = String(m.id);
          return (
            <Choice key={id} selected={selected.includes(id)} onClick={() => onChange(toggled(value, id))}>
              <Avatar user={memberAvatar(members, id)} size={18} />
              <span className="pr-1">{m.login}</span>
            </Choice>
          );
        })}
      </div>
    );
  }
  if (type === "date") {
    return (
      <div className="flex items-center gap-1.5">
        <Choice selected={value === "today"} onClick={() => onChange(value === "today" ? undefined : "today")}>
          <span className="px-1 font-medium">{t("dates.today")}</span>
        </Choice>
        <div className="min-w-0 flex-1 rounded-[8px] border border-line">
          <DatePicker value={typeof value === "string" && value !== "today" ? value : undefined} onChange={onChange} />
        </div>
      </div>
    );
  }
  return null;
}

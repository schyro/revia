import type { CSSProperties, ReactNode } from "react";
import { Calendar, Flag } from "lucide-react";
import { readValue, type PropertyDefinition } from "@revia/core";
import type { BoardCardStyle } from "../../lib/appearance";
import type { Row } from "../../lib/database";
import { memberAvatar, useMembers } from "../../lib/members";
import { PageIcon } from "../PageIcon";
import { Avatar } from "../SyncBadge";
import { colorHex, formatDate } from "./meta";
import { ValueView } from "./PropertyValue";
import { useTranslation } from "../../lib/i18n";

export function BoardCard({
  row,
  properties,
  cardStyle,
  tint,
  lifted,
  active,
  titleEditor,
  onTitleDoubleClick,
}: {
  row: Row;
  properties: PropertyDefinition[];
  cardStyle: BoardCardStyle;
  tint?: string;
  lifted?: boolean;
  /** The row is open in the side peek. */
  active?: boolean;
  titleEditor?: ReactNode;
  onTitleDoubleClick?: () => void;
}) {
  const t = useTranslation();
  const chips: ReactNode[] = [];
  const metadata: ReactNode[] = [];
  const people = new Set<string>();
  for (const property of properties) {
    const raw = row.values[property.id];
    const value = readValue(property, raw);
    if (value === undefined || value === "" || value === false) continue;
    if (property.type === "person") {
      for (const id of value as string[]) people.add(id);
    } else if (property.type === "date" || property.type === "select" || property.type === "status") {
      metadata.push(<CardMeta key={property.id} property={property} value={value as string} />);
    } else {
      chips.push(<ValueView key={property.id} property={property} raw={raw} />);
    }
  }

  const assigned = people.size > 0;
  const edge = cardStyle === "edge-accent";
  const peopleView = assigned ? <CardPeople ids={[...people]} cardStyle={cardStyle} /> : null;

  return (
    <article
      data-card-style={cardStyle}
      style={tint ? ({ "--c": colorHex(tint) } as CSSProperties) : undefined}
      className={`cursor-pointer rounded-[10px] border border-line px-3 py-2 transition-colors hover:border-line-strong ${
        edge && assigned
          ? "border-l-[3px] border-l-accent bg-[color-mix(in_srgb,var(--accent)_8%,var(--panel-2))] pl-2.5 hover:border-l-accent"
          : tint ? "bg-[color-mix(in_srgb,var(--c)_10%,var(--panel-2))]" : "bg-panel-2"
      } ${lifted ? "m-lifted border-line-strong" : ""} ${active ? "ring-1 ring-accent/60" : ""}`}
    >
      <div className="flex min-h-5 items-start gap-1.5 pr-6 text-[13.5px] leading-snug font-medium">
        <PageIcon page={row.page} size={16} fallback={false} className="mt-px" />
        {titleEditor ?? (
          <span className={`min-w-0 flex-1 wrap-anywhere ${row.page.title ? "" : "text-faint"}`} onDoubleClick={onTitleDoubleClick}>
            {row.page.title || t("common.untitled")}
          </span>
        )}
        {cardStyle === "compact" && !titleEditor && peopleView}
      </div>
      {(chips.length > 0 || metadata.length > 0 || (edge && assigned)) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          {edge && peopleView}
          {chips}
          {metadata}
        </div>
      )}
      {cardStyle === "assignment-row" && assigned && <div className="mt-2 border-t border-line pt-1.5">{peopleView}</div>}
    </article>
  );
}

function CardPeople({ ids, cardStyle }: { ids: string[]; cardStyle: BoardCardStyle }) {
  const t = useTranslation();
  const members = useMembers();
  const people = ids.map((id) => ({ id, ...memberAvatar(members, id) }));
  const names = people.map((p) => p.login).join(", ");
  const compact = cardStyle === "compact";
  const edge = cardStyle === "edge-accent";
  const visible = people.slice(0, edge ? 1 : 3);
  const overflow = people.length - visible.length;

  return (
    <span
      role="group"
      aria-label={t("database.card.assignees", { people: names })}
      data-tooltip={names}
      className={`inline-flex max-w-full min-w-0 items-center gap-1.5 ${
        compact ? "ml-auto shrink-0 self-center" : edge ? "rounded-full bg-accent/10 py-0.5 pr-2 pl-0.5 text-fg" : "text-muted"
      }`}
    >
      <span aria-hidden="true" className="inline-flex shrink-0 items-center -space-x-0.5 [&>*]:shrink-0">
        {visible.map((person) => <Avatar key={person.id} user={person} size={edge ? 16 : 18} />)}
      </span>
      {compact ? (
        overflow > 0 && <span aria-hidden="true" className="text-[11px] text-muted">+{overflow}</span>
      ) : (
        <span aria-hidden="true" className="truncate text-[12px]">
          {people[0]!.login}{people.length > 1 ? ` +${people.length - 1}` : ""}
        </span>
      )}
    </span>
  );
}

function CardMeta({ property, value }: { property: PropertyDefinition; value: string }) {
  if (property.type === "date") {
    return (
      <span className="inline-flex min-w-0 items-center gap-1 text-[12.5px] text-muted">
        <Calendar className="size-3.5 shrink-0" />
        <span className="truncate">{formatDate(value)}</span>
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

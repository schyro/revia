import { useState } from "react";
import { Check } from "lucide-react";
import { memberAvatar, publishMember, useMembers } from "../../lib/members";
import { Avatar } from "../SyncBadge";
import { Popover } from "../ui/Popover";
import { useTranslation } from "../../lib/i18n";
import { pickerInputClass, usePickerList } from "./usePickerList";

/** Avatars (and logins when roomy) for a Person value. */
export function PersonView({ ids, compact }: { ids: string[]; compact?: boolean }) {
  const members = useMembers();
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {ids.map((id) => {
        const m = memberAvatar(members, id);
        return (
          <span key={id} className="inline-flex items-center gap-1.5 text-[12.5px]">
            <Avatar user={m} size={18} />
            {!compact && <span className="truncate">{m.login}</span>}
          </span>
        );
      })}
    </span>
  );
}

/** Searchable member list; `ids` are the checked members. */
export function PersonList({ ids, onToggle }: { ids: string[]; onToggle: (id: string) => void }) {
  const t = useTranslation();
  const members = useMembers();
  const [query, setQuery] = useState("");
  const filtered = members.filter((m) => m.login.toLowerCase().includes(query.trim().toLowerCase()));

  const toggle = (id: string) => {
    const member = members.find((m) => String(m.id) === id);
    if (member && !ids.includes(id)) publishMember(member);
    onToggle(id);
  };

  const { inputProps, listProps, rowProps, home } = usePickerList({
    rows: filtered.map((m) => String(m.id)),
    selected: ids,
    onPick: toggle,
    onRemoveLast: toggle,
  });

  return (
    // While there is search text, Ctrl+Z belongs to the field.
    <div data-app-undo={query === "" || undefined} className="w-60">
      <input
        autoFocus
        {...inputProps}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          home(e.target.value.trim() !== "");
        }}
        placeholder={t("people.searchPlaceholder")}
        aria-label={t("people.searchPlaceholder")}
        className={pickerInputClass}
      />
      <div {...listProps} aria-multiselectable aria-label={t("database.propertyType.person")} className="relative max-h-64 overflow-y-auto">
        {filtered.map((m) => {
          const id = String(m.id);
          return (
            <div key={id} {...rowProps(id)}>
              <Avatar user={memberAvatar(members, id)} size={20} />
              <span className="min-w-0 flex-1 truncate">{m.login}</span>
              {ids.includes(id) && <Check className="size-3.5 text-accent" />}
            </div>
          );
        })}
      </div>
      {filtered.length === 0 && <p className="px-2 py-2 text-[12.5px] text-faint">{t("people.noResults")}</p>}
    </div>
  );
}

/** Editable Person value: shows assignees and opens a member picker. */
export function PersonEditor({ ids, onChange }: { ids: string[]; onChange: (ids: string[] | undefined) => void }) {
  const t = useTranslation();
  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    onChange(next.length ? next : undefined);
  };

  return (
    <Popover
      trigger={(props) => (
        <button type="button" {...props} className="flex min-h-7 w-full min-w-0 items-center rounded-[6px] px-1.5 py-1 text-left hover:bg-hover">
          {ids.length ? <PersonView ids={ids} /> : <span className="text-[13px] text-faint">{t("common.empty")}</span>}
        </button>
      )}
    >
      {() => <PersonList ids={ids} onToggle={toggle} />}
    </Popover>
  );
}

import { useState } from "react";
import { Check } from "lucide-react";
import { memberAvatar, publishMember, useMembers } from "../../lib/members";
import { Avatar } from "../SyncBadge";
import { Popover } from "../ui/Popover";
import { useTranslation } from "../../lib/i18n";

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

  return (
    <div className="w-60">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && filtered[0]) {
            e.preventDefault();
            toggle(String(filtered[0].id));
          }
        }}
        placeholder={t("people.searchPlaceholder")}
        className="mb-1 w-full rounded-[8px] border border-line bg-panel px-2.5 py-1.5 text-[13px] outline-none placeholder:text-faint focus:border-accent"
      />
      <div className="max-h-64 overflow-y-auto">
        {filtered.map((m) => {
          const id = String(m.id);
          return (
            <button
              key={id}
              type="button"
              role="option"
              aria-selected={ids.includes(id)}
              onClick={() => toggle(id)}
              className="flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[13px] hover:bg-hover"
            >
              <Avatar user={memberAvatar(members, id)} size={20} />
              <span className="min-w-0 flex-1 truncate">{m.login}</span>
              {ids.includes(id) && <Check className="size-3.5 text-accent" />}
            </button>
          );
        })}
        {filtered.length === 0 && <p className="px-2 py-2 text-[12.5px] text-faint">{t("people.noResults")}</p>}
      </div>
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

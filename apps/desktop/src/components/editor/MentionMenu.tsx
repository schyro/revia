import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { SuggestionMenuController, type SuggestionMenuProps } from "@blocknote/react";
import { searchTokens, templateTreeIds, titleScore } from "@revia/core";
import { FileText, SquareKanban, User } from "lucide-react";
import { currentUserId, useSession } from "../../lib/session";
import { useMembers } from "../../lib/members";
import { usePages } from "../../lib/workspace";
import type { editorSchema } from "./schema";

type MentionEditor = typeof editorSchema.BlockNoteEditor;

/**
 * A suggestion item with its own React key. BlockNote's default menu keys items by
 * title, so two pages with the same title ("Untitled") collide and leave a stale row.
 */
type MentionItem = { key: string; title: string; group: "People" | "Pages"; icon: ReactNode; onItemClick: () => void };

const MAX_PEOPLE = 6;
const MAX_PAGES = 8;

/** The `@` suggestion menu: people of the active teamspace first, then pages. */
export function MentionMenu({ editor }: { editor: MentionEditor }) {
  const inTeamspace = useSession((s) => s.activeRepoId !== null);
  const members = useMembers();
  const pages = usePages();

  const getItems = useCallback(
    async (query: string): Promise<MentionItem[]> => {
      const tokens = searchTokens(query);
      const insert = (kind: "person" | "page", id: string) => {
        editor.insertInlineContent([
          { type: "mention", props: { kind, id, mentionId: crypto.randomUUID(), by: currentUserId(), at: Date.now() } },
          " ",
        ]);
      };

      const people = inTeamspace
        ? members
            .map((m) => ({ m, score: titleScore(m.login, tokens) }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, MAX_PEOPLE)
            .map(({ m }): MentionItem => ({
              key: `person:${m.id}`,
              title: m.login,
              group: "People",
              icon: m.avatarUrl ? <img src={m.avatarUrl} alt="" className="size-4 rounded-full" /> : <User className="size-4" />,
              onItemClick: () => insert("person", String(m.id)),
            }))
        : [];

      const hidden = templateTreeIds(pages);
      const pageItems = pages
        .filter((p) => !p.archived && !hidden.has(p.id))
        .map((p) => ({ p, score: titleScore(p.title, tokens) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_PAGES)
        .map(({ p }): MentionItem => ({
          key: `page:${p.id}`,
          title: p.title.trim() ? p.title : "Untitled",
          group: "Pages",
          icon: p.icon ? (
            <span className="text-[14px] leading-none">{p.icon}</span>
          ) : p.kind === "database" ? (
            <SquareKanban className="size-4" />
          ) : (
            <FileText className="size-4" />
          ),
          onItemClick: () => insert("page", p.id),
        }));

      return [...people, ...pageItems];
    },
    [editor, inTeamspace, members, pages],
  );

  return (
    <SuggestionMenuController
      triggerCharacter="@"
      getItems={getItems}
      suggestionMenuComponent={MentionList}
      onItemClick={(item) => item.onItemClick()}
    />
  );
}

function MentionList({ items, selectedIndex, onItemClick }: SuggestionMenuProps<MentionItem>) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  if (items.length === 0) {
    return <div className="rounded-[12px] border border-line-strong bg-panel px-3 py-2 text-[13px] text-muted shadow-lg">No matches</div>;
  }

  return (
    <div
      ref={listRef}
      role="listbox"
      className="max-h-80 w-64 overflow-y-auto rounded-[12px] border border-line-strong bg-panel p-1 text-fg shadow-[0_20px_50px_-20px_rgba(0,0,0,0.6)]"
    >
      {items.map((item, index) => (
        <div key={item.key}>
          {item.group !== items[index - 1]?.group && (
            <div className="px-2 pt-1.5 pb-1 text-[11px] font-semibold tracking-wider text-faint uppercase">{item.group}</div>
          )}
          <div
            role="option"
            aria-selected={index === selectedIndex}
            // Keep focus in the editor so the mention is inserted at the cursor.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onItemClick?.(item)}
            className={`flex cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 text-[13px] ${
              index === selectedIndex ? "bg-panel-2 text-fg" : "text-muted hover:bg-hover hover:text-fg"
            }`}
          >
            <span className="grid size-5 shrink-0 place-items-center text-muted">{item.icon}</span>
            <span className="truncate">{item.title}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

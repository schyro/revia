import type { ReactNode } from "react";
import changelog from "../../../../CHANGELOG.md?raw";
import { OnlineAvatars } from "../components/SyncBadge";
import { windowControlsInset } from "../components/WindowControls";
import { useTranslation } from "../lib/i18n";

function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(/\*\*([^*]+)\*\*|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g)) {
    parts.push(text.slice(end, match.index));
    parts.push(match[1] !== undefined ? (
      <strong key={match.index} className="font-semibold text-fg">{match[1]}</strong>
    ) : (
      <a key={match.index} href={match[3]} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">
        {match[2]}
      </a>
    ));
    end = match.index + match[0].length;
  }
  parts.push(text.slice(end));
  return parts;
}

// Release notes use Markdown headings, paragraphs and bullet lists.
const notes = changelog.trim().split(/\r?\n(?:[\t ]*\r?\n)+/).map((block, index) => {
  if (block.startsWith("# ")) return <h2 key={index} className="text-2xl font-semibold tracking-tight">{inline(block.slice(2))}</h2>;
  if (block.startsWith("## ")) return <h3 key={index} className="pt-2 text-base font-semibold">{inline(block.slice(3))}</h3>;
  if (block.startsWith("- ")) {
    return (
      <ul key={index} className="list-disc space-y-2 pl-5 text-muted">
        {block.slice(2).split(/\r?\n- /).map((item, itemIndex) => <li key={itemIndex}>{inline(item)}</li>)}
      </ul>
    );
  }
  return <p key={index} className="text-muted">{inline(block)}</p>;
});

export function ChangelogPage() {
  const t = useTranslation();
  return (
    <>
      <header
        data-tauri-drag-region
        className={`flex h-12 shrink-0 items-center gap-2 border-b border-line px-8 text-[13px] ${windowControlsInset}`}
      >
        <h1 className="font-medium">{t("navigation.changelog")}</h1>
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <OnlineAvatars />
      </header>
      <div className="flex-1 overflow-y-auto">
        <article lang="en" className="mx-auto max-w-180 space-y-4 px-8 py-10 text-sm leading-relaxed">
          {notes}
        </article>
      </div>
    </>
  );
}

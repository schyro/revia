import { useEffect, useState, type ReactNode } from "react";
import { Bug, Server, Sparkles, Wrench, type LucideIcon } from "lucide-react";
import changelog from "../../../../CHANGELOG.md?raw";
import { Modal } from "./ui/Dialog";
import { useTranslation } from "../lib/i18n";
import { takeUpdatedVersion } from "../lib/whats-new";

const OPEN_EVENT = "revia:open-changelog";

/** Opens the changelog dialog from anywhere. */
export function openChangelog(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

type Block = { kind: "list"; items: string[] } | { kind: "text"; text: string };
type Section = { title: string; blocks: Block[] };
type Release = { title: string; intro: Block[]; sections: Section[] };

/** Splits the Markdown release notes into releases (`#`), sections (`##`), lists and paragraphs. */
function parseReleases(source: string): Release[] {
  const releases: Release[] = [];
  for (const block of source.trim().split(/\r?\n(?:[\t ]*\r?\n)+/)) {
    if (block.startsWith("# ")) {
      releases.push({ title: block.slice(2).trim(), intro: [], sections: [] });
      continue;
    }
    const release = releases[releases.length - 1];
    if (!release) continue;
    if (block.startsWith("## ")) {
      release.sections.push({ title: block.slice(3).trim(), blocks: [] });
      continue;
    }
    const parsed: Block = block.startsWith("- ")
      ? { kind: "list", items: block.slice(2).split(/\r?\n- /) }
      : { kind: "text", text: block };
    (release.sections[release.sections.length - 1]?.blocks ?? release.intro).push(parsed);
  }
  return releases;
}

/** Read once per start, so a remount does not open the notes again. */
const openAtStart = takeUpdatedVersion();

const releases = parseReleases(changelog);

function sectionIcon(title: string): LucideIcon {
  const lower = title.toLowerCase();
  if (lower.startsWith("what's new")) return Sparkles;
  if (lower.startsWith("fix")) return Bug;
  if (lower.includes("relay")) return Server;
  return Wrench;
}

function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let end = 0;
  // Code spans come first so `**` or link syntax inside backticks stays literal.
  const pattern = /`([^`]+)`|\*\*((?:[^*`]|`[^`]*`)+)\*\*|\[((?:[^\]`]|`[^`]*`)+)\]\((https:\/\/[^\s)]+)\)/g;
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(end, match.index));
    if (match[1] !== undefined) {
      parts.push(
        <code key={match.index} className="rounded-sm border border-line bg-panel-2 px-1 font-mono text-[0.9em] break-words text-fg">
          {match[1]}
        </code>,
      );
    } else if (match[2] !== undefined) {
      parts.push(<strong key={match.index} className="font-semibold text-fg">{inline(match[2])}</strong>);
    } else {
      parts.push(
        <a key={match.index} href={match[4]} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-2">
          {inline(match[3]!)}
        </a>,
      );
    }
    end = match.index + match[0].length;
  }
  parts.push(text.slice(end));
  return parts;
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return blocks.map((block, index) =>
    block.kind === "list" ? (
      <ul key={index} className="space-y-2">
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex} className="relative pl-4 text-muted before:absolute before:top-[0.6em] before:left-0 before:size-1.5 before:rounded-full before:bg-line-strong">
            {inline(item)}
          </li>
        ))}
      </ul>
    ) : (
      <p key={index} className="text-muted">{inline(block.text)}</p>
    ),
  );
}

function ReleaseNotes({ release, latest }: { release: Release; latest: boolean }) {
  const t = useTranslation();
  const version = /v\d+\.\d+\.\d+\S*/.exec(release.title)?.[0];
  return (
    <section className="relative pl-7">
      <span
        aria-hidden
        className={`absolute top-1.5 left-0 size-3 rounded-full border-2 ${latest ? "border-transparent bg-accent-gradient" : "border-line-strong bg-panel"}`}
      />
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold tracking-tight">{version ?? release.title}</h3>
        {latest && (
          <span className="rounded-full bg-accent-gradient px-2 py-0.5 text-[11px] font-semibold text-on-accent">
            {t("changelog.latest")}
          </span>
        )}
      </header>
      {release.intro.length > 0 && <div className="mt-2 space-y-2"><Blocks blocks={release.intro} /></div>}
      <div className="mt-3 space-y-3">
        {release.sections.map((section) => {
          const Icon = sectionIcon(section.title);
          return (
            <div key={section.title} className="rounded-card border border-line bg-surface px-4 py-3">
              <h4 className="mb-2 flex items-center gap-2 text-[12px] font-semibold tracking-wide text-faint uppercase">
                <Icon className="size-3.5" />
                {section.title}
              </h4>
              <div className="space-y-2"><Blocks blocks={section.blocks} /></div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Release notes from CHANGELOG.md in a modal, newest first; opens by itself after an update. Mount once. */
export function ChangelogDialog() {
  const t = useTranslation();
  const [open, setOpen] = useState(openAtStart);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  return (
    <Modal open={open} onClose={() => setOpen(false)} label={t("navigation.changelog")} width={920}>
      <div className="flex h-[min(720px,calc(100vh-48px))] flex-col">
        <header className="flex shrink-0 items-center gap-3 border-b border-line px-6 py-5 pr-14">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight">{t("navigation.changelog")}</h2>
            <p className="text-[13px] text-muted">{t("changelog.subtitle")}</p>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <article lang="en" className="relative space-y-8 px-6 py-6 text-[13.5px] leading-relaxed">
            <span aria-hidden className="absolute top-8 bottom-8 left-[29px] w-px bg-line" />
            {releases.map((release, index) => (
              <ReleaseNotes key={release.title} release={release} latest={index === 0} />
            ))}
          </article>
        </div>
      </div>
    </Modal>
  );
}

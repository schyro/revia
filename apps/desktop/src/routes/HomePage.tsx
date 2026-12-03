import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, FileText, HardDrive, SquareKanban } from "lucide-react";
import { createPage, hiddenTreeIds } from "@revia/core";
import { createDatabase } from "../lib/database";
import { markCreated } from "../lib/motion";
import { undoableTree } from "../lib/undo";
import { usePages, workspaceDoc } from "../lib/workspace";
import { currentUserId, useSession } from "../lib/session";
import { PageIcon } from "../components/PageIcon";
import { SyncBadge } from "../components/SyncBadge";
import { windowControlsInset } from "../components/WindowControls";
import type { PageMeta } from "@revia/core";

/** Database rows are listed inside their board, not among recent pages. */
function isRow(pages: PageMeta[], page: PageMeta) {
  return pages.some((p) => p.id === page.parentId && p.kind === "database");
}

function greeting(hour: number): string {
  if (hour < 5) return "Good night";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function HomePage() {
  const navigate = useNavigate();
  const allPages = usePages();
  const hidden = hiddenTreeIds(allPages);
  const pages = allPages.filter((page) => !page.archived && !hidden.has(page.id));
  const recent = [...pages].filter((page) => !isRow(pages, page)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 6);
  const teamspace = useSession((s) => s.teamspaces.find((t) => t.repoId === s.activeRepoId) ?? null);

  const newPage = () => {
    const id = markCreated(undoableTree(() => createPage(workspaceDoc, { parentId: null, kind: "page", createdBy: currentUserId() })));
    void navigate({ to: "/p/$pageId", params: { pageId: id } });
  };

  const newBoard = () => {
    const id = markCreated(undoableTree(createDatabase));
    void navigate({ to: "/p/$pageId", params: { pageId: id } });
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <header data-tauri-drag-region className={`sticky top-0 z-10 flex h-12 items-center border-b border-line bg-bg px-8 text-[13px] font-medium ${windowControlsInset}`}>
        Home
      </header>

      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-8 py-8">
        <section className="relative overflow-hidden rounded-[20px] border border-line bg-panel p-8 shadow-card [background-image:var(--hero)]">
          <div className="pointer-events-none absolute -top-24 -right-16 size-80 rounded-full bg-[radial-gradient(circle,color-mix(in_srgb,var(--accent-2)_35%,transparent),transparent_70%)] opacity-70 blur-md" />
          <h1 className="relative text-[28px] font-bold tracking-tight">
            {greeting(new Date().getHours())}, <span className="text-gradient">welcome back</span>
          </h1>
          <p className="relative mt-2 max-w-lg text-sm leading-relaxed text-muted">
            {teamspace
              ? `Everything here is shared with everyone who can access ${teamspace.fullName}, and keeps working offline.`
              : "These notes live on this device and work offline. Add a teamspace from the menu at the top left to share and sync."}
          </p>
          <div className="relative mt-4 flex items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-line-strong bg-panel px-2.5 py-1">
              <SyncBadge />
            </span>
            <span className="rounded-full border border-line-strong bg-panel px-2.5 py-1 text-xs text-muted">
              {pages.length} {pages.length === 1 ? "page" : "pages"}
            </span>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
          <ActionCard color="#38bdf8" Icon={FileText} title="New page" text="Write notes, docs, and specs with blocks." onClick={newPage} />
          <ActionCard color="#a78bfa" Icon={SquareKanban} title="New board" text="Kanban and table views with status, priority, and tags." onClick={newBoard} />
          <ActionCard color="#34d399" Icon={HardDrive} title="Offline first" text="Every change is stored locally first." badge="On" />
        </section>

        <section>
          <h2 className="mb-3 text-[15px] font-semibold">Recently created</h2>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
            {recent.map((page) => (
              <Link
                key={page.id}
                to="/p/$pageId"
                params={{ pageId: page.id }}
                className="group flex items-center gap-3 rounded-card border border-line bg-panel px-4 py-3 transition-colors hover:border-line-strong hover:bg-panel-2"
              >
                <span className="grid size-8 place-items-center rounded-[9px] bg-panel-2 text-base">
                  <PageIcon page={page} size={16} className="text-muted" />
                </span>
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{page.title || "Untitled"}</span>
                <ArrowRight className="size-4 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function ActionCard({
  color,
  Icon,
  title,
  text,
  badge,
  onClick,
}: {
  color: string;
  Icon: typeof FileText;
  title: string;
  text: string;
  badge?: string;
  onClick?: () => void;
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      style={{ "--c": color } as React.CSSProperties}
      className={`relative overflow-hidden rounded-card border border-line bg-panel p-5 text-left shadow-card [background-image:linear-gradient(160deg,color-mix(in_srgb,var(--c)_10%,transparent),transparent_55%)] ${
        onClick ? "cursor-pointer transition-colors hover:border-line-strong" : ""
      }`}
    >
      <div className="grid size-9.5 place-items-center rounded-[11px] border border-[color-mix(in_srgb,var(--c)_35%,transparent)] bg-[color-mix(in_srgb,var(--c)_14%,transparent)] text-(--c)">
        <Icon className="size-4.5" />
      </div>
      <h3 className="mt-3.5 text-[15px] font-semibold">{title}</h3>
      <p className="mt-1 text-[12.5px] leading-normal text-muted">{text}</p>
      {badge && (
        <span className="absolute top-4 right-4 rounded-full border border-line-strong px-2 py-0.5 text-[11px] text-faint">{badge}</span>
      )}
    </Tag>
  );
}

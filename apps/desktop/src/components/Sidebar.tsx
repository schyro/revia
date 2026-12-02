import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useInbox } from "../lib/inbox";
import { ChevronRight, FileText, House, Inbox as InboxIcon, LayoutTemplate, LogIn, LogOut, Monitor, Moon, Plus, Search, SquareKanban, Sun } from "lucide-react";
import { openQuickSwitcher, quickSwitcherHint } from "./QuickSwitcher";
import { createDatabase } from "../lib/database";
import { MenuItem, MenuLabel, MenuSeparator, Popover } from "./ui/Popover";
import { createPage } from "@revia/core";
import { useThemeStore, type ThemePreference } from "../lib/theme";
import { usePages, workspaceDoc } from "../lib/workspace";
import { createPageTemplate, instantiate, pageTemplatesOf } from "../lib/templates";
import { undoableTree } from "../lib/undo";
import { authSignOut } from "../lib/auth-api";
import { clearTickets, currentUserId, devMode, userColor, useSession } from "../lib/session";
import { PageTree, TreeNode } from "./PageTree";
import { SignInDialog } from "./SignInDialog";
import { Avatar } from "./SyncBadge";
import { TeamspaceSwitcher } from "./TeamspaceSwitcher";
import { UpdateBanner } from "./UpdateBanner";

export function Sidebar() {
  const navigate = useNavigate();

  const addPage = () => {
    const id = undoableTree(() => createPage(workspaceDoc, { parentId: null, kind: "page", createdBy: currentUserId() }));
    void navigate({ to: "/p/$pageId", params: { pageId: id } });
  };

  const templates = pageTemplatesOf(usePages());

  const addFromTemplate = (templateId: string) => {
    // The pages are created before `instantiate` first awaits, so they are recorded.
    void undoableTree(() => instantiate(templateId, { kind: "page" }))
      .then((id) => navigate({ to: "/p/$pageId", params: { pageId: id } }))
      .catch((error: unknown) => console.error("Could not create a page from the template", error));
  };

  const addBoard = () => {
    const id = undoableTree(createDatabase);
    void navigate({ to: "/p/$pageId", params: { pageId: id } });
  };

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-line bg-surface/80 backdrop-blur-xl">
      <div data-tauri-drag-region className="px-2 pt-3 pb-2">
        <TeamspaceSwitcher />
      </div>

      <nav className="flex flex-col gap-0.5 px-2">
        <Link
          to="/"
          className="flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-[13.5px] text-muted hover:bg-hover hover:text-fg"
          activeProps={{ className: "bg-panel-2 !text-fg" }}
          activeOptions={{ exact: true }}
        >
          <House className="size-4" />
          Home
        </Link>
        <button
          type="button"
          onClick={openQuickSwitcher}
          className="flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-[13.5px] text-muted hover:bg-hover hover:text-fg"
        >
          <Search className="size-4" />
          <span className="flex-1">Search</span>
          <span className="text-[11px] text-faint">{quickSwitcherHint}</span>
        </button>
        <InboxLink />
      </nav>

      <div className="mt-4 flex items-center justify-between px-4 pb-1">
        <span className="text-[11px] font-semibold tracking-wider text-faint uppercase">Pages</span>
        <Popover
          placement="bottom-end"
          trigger={(props) => (
            <button
              type="button"
              {...props}
              title="New"
              aria-label="New page or board"
              className="grid size-6 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
            >
              <Plus className="size-4" />
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuItem
                onClick={() => {
                  close();
                  addPage();
                }}
              >
                <FileText className="size-3.5 text-muted" /> Page
              </MenuItem>
              <MenuItem
                onClick={() => {
                  close();
                  addBoard();
                }}
              >
                <SquareKanban className="size-3.5 text-muted" /> Board
              </MenuItem>
              {templates.length > 0 && (
                <>
                  <MenuSeparator />
                  <MenuLabel>From template</MenuLabel>
                  {templates.map((template) => (
                    <MenuItem
                      key={template.id}
                      onClick={() => {
                        close();
                        addFromTemplate(template.id);
                      }}
                    >
                      <span className="grid size-3.5 place-items-center text-[12px]">
                        {template.icon ?? <LayoutTemplate className="size-3.5 text-muted" />}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{template.title || "Untitled"}</span>
                    </MenuItem>
                  ))}
                </>
              )}
            </>
          )}
        </Popover>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <PageTree />
        <TemplatesSection templates={templates} />
      </div>

      <div className="flex flex-col gap-2 border-t border-line p-3">
        <UpdateBanner />
        <AccountRow />
        <ThemeSwitch />
      </div>
    </aside>
  );
}

/** Collapsible list of page templates with a button that creates an empty one. */
function TemplatesSection({ templates }: { templates: ReturnType<typeof pageTemplatesOf> }) {
  const navigate = useNavigate();
  const pages = usePages();
  const [expanded, setExpanded] = useState(true);

  const addTemplate = () => {
    const id = createPageTemplate();
    setExpanded(true);
    void navigate({ to: "/p/$pageId", params: { pageId: id } });
  };

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between pr-1 pl-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className="flex items-center gap-1 rounded-md px-1 py-0.5 text-[11px] font-semibold tracking-wider text-faint uppercase hover:text-fg"
        >
          <ChevronRight className={`size-3 transition-transform ${expanded ? "rotate-90" : ""}`} />
          Templates
        </button>
        <button
          type="button"
          title="New template"
          aria-label="New page template"
          onClick={addTemplate}
          className="grid size-6 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
        >
          <Plus className="size-4" />
        </button>
      </div>
      {expanded &&
        (templates.length > 0 ? (
          <ul className="flex flex-col gap-px">
            {templates.map((template) => (
              <TreeNode key={template.id} page={template} pages={pages} depth={0} />
            ))}
          </ul>
        ) : (
          <p className="px-2.5 py-1 text-[12.5px] text-faint">No templates yet.</p>
        ))}
    </div>
  );
}

/** Inbox nav item with the unread count; only in a teamspace while signed in. */
function InboxLink() {
  const visible = useSession((s) => s.activeRepoId !== null && s.user !== null);
  const { unread } = useInbox();
  if (!visible) return null;
  return (
    <Link
      to="/inbox"
      className="flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-[13.5px] text-muted hover:bg-hover hover:text-fg"
      activeProps={{ className: "bg-panel-2 !text-fg" }}
    >
      <InboxIcon className="size-4" />
      <span className="flex-1">Inbox</span>
      {unread > 0 && (
        <span className="rounded-full bg-accent px-1.5 text-[11px] leading-4.5 font-medium text-white">{unread > 99 ? "99+" : unread}</span>
      )}
    </Link>
  );
}

/** Signed-in GitHub account with sign-out, or a sign-in button. */
function AccountRow() {
  const user = useSession((s) => s.user);
  const setUser = useSession((s) => s.setUser);
  const [signingIn, setSigningIn] = useState(false);

  if (!user) {
    return (
      <>
        <button
          type="button"
          onClick={() => setSigningIn(true)}
          className="flex items-center gap-2 rounded-control border border-line bg-panel px-2.5 py-1.5 text-[13px] text-muted hover:text-fg"
        >
          <LogIn className="size-3.5" /> Sign in with GitHub
        </button>
        <SignInDialog open={signingIn} onClose={() => setSigningIn(false)} />
      </>
    );
  }

  return (
    <Popover
      placement="top-start"
      trigger={(props) => (
        <button type="button" {...props} className="flex items-center gap-2 rounded-control px-1.5 py-1 text-left hover:bg-hover">
          <Avatar user={{ login: user.login, avatar: user.avatarUrl, color: userColor(user.id) }} size={22} />
          <span className="min-w-0 flex-1 truncate text-[13px]">{user.name ?? user.login}</span>
        </button>
      )}
    >
      {(close) => (
        <MenuItem
          danger
          onClick={() => {
            close();
            if (devMode) return;
            void authSignOut().then(() => {
              clearTickets();
              setUser(null);
            });
          }}
        >
          <LogOut className="size-3.5" /> Sign out
        </MenuItem>
      )}
    </Popover>
  );
}

const themeOptions: { value: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
];

function ThemeSwitch() {
  const preference = useThemeStore((s) => s.preference);
  const setPreference = useThemeStore((s) => s.setPreference);

  return (
    <div className="grid grid-cols-3 gap-1 rounded-control border border-line bg-panel p-1" role="radiogroup" aria-label="Theme">
      {themeOptions.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={preference === value}
          title={label}
          onClick={() => setPreference(value)}
          className={`grid place-items-center rounded-[7px] py-1.5 transition-colors hover:text-fg ${
            preference === value ? "bg-panel-2 text-fg shadow-[inset_0_0_0_1px_var(--line-strong)]" : "text-muted"
          }`}
        >
          <Icon className="size-3.5" />
        </button>
      ))}
    </div>
  );
}

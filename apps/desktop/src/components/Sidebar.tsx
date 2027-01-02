import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useFavoritePages, useFavorite, useReorderFavorites } from "../lib/favorites";
import { useInbox } from "../lib/inbox";
import { InboxPanel } from "./InboxPanel";
import { Archive, CalendarDays, ChevronRight, FileText, Folder, History, House, Inbox as InboxIcon, LayoutTemplate, ListTodo, LogIn, LogOut, PanelLeft, PanelLeftClose, Plus, Presentation, Search, Settings, SquareKanban, Star, Table2, Trash2 } from "lucide-react";
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, sidebarToggleHint, useSidebarPrefs } from "../lib/sidebar-prefs";
import { openQuickSwitcher, quickSwitcherHint } from "./QuickSwitcher";
import { actionHint } from "../lib/actions";
import { MenuItem, MenuLabel, MenuSeparator, openContextMenu, Popover, Submenu, type PopoverHandle } from "./ui/Popover";
import type { PageMeta } from "@revia/core";
import { usePageLabel } from "../lib/page-previews";
import { usePages } from "../lib/workspace";
import { createPageTemplate, pageTemplatesOf } from "../lib/templates";
import { signOut, userColor, useSession } from "../lib/session";
import { DropLine, PageTree, RenameInput, RowMenu, TreeNode, usePageRow } from "./PageTree";
import { hasOwnIcon, PageIcon } from "./PageIcon";
import { appSettingsHint, openAppSettings } from "./settings/AppSettings";
import { openChangelog } from "./ChangelogDialog";
import { SignInDialog } from "./SignInDialog";
import { Avatar } from "./SyncBadge";
import { TeamspaceSwitcher } from "./TeamspaceSwitcher";
import { UpdateBanner } from "./UpdateBanner";
import { Collapse } from "./ui/Collapse";
import { Tree } from "./ui/Tree";
import { flash, markCreated, useFlashing } from "../lib/motion";
import { useCreateActions } from "../lib/create-actions";
import { useTranslation } from "../lib/i18n";
import { showError } from "../lib/toast";

export function Sidebar() {
  const t = useTranslation();
  const width = useSidebarPrefs((s) => s.width);
  const pagesCollapsed = useSidebarPrefs((s) => s.collapsed.pages);
  const toggleCollapsed = useSidebarPrefs((s) => s.toggleCollapsed);
  const toggleHidden = useSidebarPrefs((s) => s.toggleHidden);
  const hidden = useSidebarPrefs((s) => s.hiddenItems);
  const contextMenu = useRef<PopoverHandle>(null);
  const openSidebarMenu = openContextMenu(contextMenu);

  const templates = pageTemplatesOf(usePages());
  const { newPage, newBoard, newTable, newWhiteboard, newFolder, newFromTemplate } = useCreateActions();
  const createItems = [
    { label: t("pages.page"), Icon: FileText, create: newPage, shortcut: actionHint("page.new") },
    { label: t("database.board.title"), Icon: SquareKanban, create: newBoard },
    { label: t("database.table.title"), Icon: Table2, create: newTable },
    { label: t("whiteboard.title"), Icon: Presentation, create: newWhiteboard },
    { label: t("pages.folder"), Icon: Folder, create: newFolder },
  ];
  const creationMenu = (close: () => void) => createItems.map(({ label, Icon, create, shortcut }) => (
    <MenuItem key={label} shortcut={shortcut} onClick={() => {
      close();
      create();
    }}>
      <Icon className="size-3.5 text-muted" /> {label}
    </MenuItem>
  ));

  return (
    <aside
      style={{ width }}
      onContextMenu={(event) => {
        if (event.defaultPrevented || !(event.target instanceof Element)) return;
        if (event.target.closest("a, button, input, [role='treeitem'], [role='separator']")) return;
        openSidebarMenu(event);
      }}
      className="relative flex shrink-0 flex-col border-r border-line bg-surface/80 backdrop-blur-xl"
    >
      <div data-tauri-drag-region className="flex items-center gap-1 px-2 pt-3 pb-2">
        <div className="min-w-0 flex-1">
          <TeamspaceSwitcher />
        </div>
        <button
          type="button"
          onClick={toggleHidden}
          data-tooltip={t("navigation.hideSidebar")}
          data-tooltip-keys={sidebarToggleHint}
          aria-label={t("navigation.hideSidebar")}
          className="grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
        >
          <PanelLeftClose className="size-4" />
        </button>
      </div>

      {/* Everything between the teamspace switcher and the account row scrolls as one. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex min-h-full flex-col">
          <nav className="flex flex-col gap-0.5 px-2">
            {!hidden.includes("home") && (
              <Link
                to="/"
                className="flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-[13.5px] text-muted hover:bg-hover hover:text-fg"
                activeProps={{ className: "bg-panel-2 !text-fg" }}
                activeOptions={{ exact: true }}
              >
                <House className="size-4" />
                {t("navigation.home")}
              </Link>
            )}
            {!hidden.includes("search") && (
              <button
                type="button"
                onClick={openQuickSwitcher}
                className="flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-[13.5px] text-muted hover:bg-hover hover:text-fg"
              >
                <Search className="size-4" />
                <span className="flex-1">{t("search.title")}</span>
                <span className="text-[11px] text-faint">{quickSwitcherHint}</span>
              </button>
            )}
            {!hidden.includes("meetings") && (
              <Link
                to="/meetings"
                className="flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-[13.5px] text-muted hover:bg-hover hover:text-fg"
                activeProps={{ className: "bg-panel-2 !text-fg" }}
              >
                <CalendarDays className="size-4" />
                {t("navigation.meetings")}
              </Link>
            )}
            {!hidden.includes("inbox") && <InboxLink />}
            {!hidden.includes("tasks") && <MyTasksLink />}
          </nav>

          {!hidden.includes("favorites") && <FavoritesSection />}

          {!hidden.includes("pages") && <div className="mt-4 flex items-center justify-between pr-3 pb-1 pl-3">
            <button
              type="button"
              aria-expanded={!pagesCollapsed}
              onClick={() => toggleCollapsed("pages")}
              className="flex items-center gap-1 rounded-md px-1 py-0.5 text-[11px] font-semibold tracking-wider text-faint uppercase hover:text-fg"
            >
              <ChevronRight data-open={!pagesCollapsed || undefined} className={`m-chevron size-3 ${pagesCollapsed ? "" : "rotate-90"}`} />
              {t("navigation.pages")}
            </button>
            <Popover
              placement="bottom-end"
              trigger={(props) => (
                <button
                  type="button"
                  {...props}
                  data-tooltip={t("common.new")}
                  aria-label={t("navigation.createWorkspaceItem")}
                  className="grid size-6 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
                >
                  <Plus className="size-4" />
                </button>
              )}
            >
              {(close) => (
                <>
                  {creationMenu(close)}
                  {templates.length > 0 && (
                    <>
                      <MenuSeparator />
                      <MenuLabel>{t("templates.fromTemplate")}</MenuLabel>
                      {templates.map((template) => (
                        <MenuItem
                          key={template.id}
                          onClick={() => {
                            close();
                            newFromTemplate(template.id);
                          }}
                        >
                          {hasOwnIcon(template) ? (
                            <PageIcon page={template} size={14} />
                          ) : (
                            <LayoutTemplate className="size-3.5 text-muted" />
                          )}
                          <span className="min-w-0 flex-1 truncate">{template.title || t("common.untitled")}</span>
                        </MenuItem>
                      ))}
                    </>
                  )}
                </>
              )}
            </Popover>
          </div>}

          <div className="flex-1 px-2 pb-3">
            {!hidden.includes("pages") && (
              <Collapse open={!pagesCollapsed}>
                <PageTree />
              </Collapse>
            )}
            {!hidden.includes("templates") && <TemplatesSection templates={templates} />}
          </div>

          {(!hidden.includes("archive") || !hidden.includes("trash") || !hidden.includes("changelog")) && (
            <nav className="flex flex-col gap-0.5 border-t border-line px-2 py-1.5">
              {!hidden.includes("archive") && <FooterLink to="/archive" label={t("navigation.archive")} icon={<Archive className="size-4" />} />}
              {!hidden.includes("trash") && <FooterLink to="/trash" label={t("navigation.trash")} icon={<Trash2 className="size-4" />} />}
              {!hidden.includes("changelog") && (
                <button type="button" onClick={openChangelog} className="flex items-center gap-2.5 rounded-control px-2.5 py-1 text-left text-[13px] text-muted hover:bg-hover hover:text-fg">
                  <History className="size-4" />
                  {t("navigation.changelog")}
                </button>
              )}
            </nav>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2 border-t border-line p-3">
        <UpdateBanner />
        <div className="flex items-center gap-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <AccountRow />
          </div>
          <button
            type="button"
            onClick={() => openAppSettings()}
            data-tooltip={t("settings.title")}
            data-tooltip-keys={appSettingsHint}
            aria-label={t("settings.title")}
            className="grid size-8 shrink-0 place-items-center rounded-control text-muted hover:bg-hover hover:text-fg"
          >
            <Settings className="size-4" />
          </button>
        </div>
      </div>
      <ResizeHandle />
      <Popover handleRef={contextMenu} trigger={() => null} returnFocus={false}>
        {(close) => (
          <>
            <Submenu label={<><Plus className="size-3.5 text-muted" /><span className="flex-1">{t("common.new")}</span></>}>
              {creationMenu(close)}
            </Submenu>
            <MenuSeparator />
            <MenuItem onClick={() => {
              close();
              openAppSettings("sidebar");
            }}>
              <PanelLeft className="size-3.5 text-muted" /> {t("navigation.editSidebar")}
            </MenuItem>
          </>
        )}
      </Popover>
    </aside>
  );
}

/** Thin drag strip on the sidebar's right edge; double-click restores the default width. */
function ResizeHandle() {
  const t = useTranslation();
  const width = useSidebarPrefs((s) => s.width);
  const setWidth = useSidebarPrefs((s) => s.setWidth);
  const resetWidth = useSidebarPrefs((s) => s.resetWidth);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ startX: number; startWidth: number; previousSelect: string } | null>(null);

  const stop = () => {
    if (!drag.current) return;
    document.body.style.userSelect = drag.current.previousSelect;
    document.body.style.cursor = "";
    drag.current = null;
    setDragging(false);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("navigation.resizeSidebar")}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={width}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { startX: event.clientX, startWidth: useSidebarPrefs.getState().width, previousSelect: document.body.style.userSelect };
        document.body.style.userSelect = "none";
        document.body.style.cursor = "col-resize";
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (drag.current) setWidth(drag.current.startWidth + event.clientX - drag.current.startX);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onDoubleClick={resetWidth}
      className={`absolute inset-y-0 -right-1 z-30 w-2 cursor-col-resize touch-none after:absolute after:inset-y-0 after:left-[3px] after:w-0.5 after:transition-colors hover:after:bg-line-strong ${
        dragging ? "after:bg-accent" : ""
      }`}
    />
  );
}

/** Collapsible list of the user's favorite pages; not rendered while there are none. */
export function FavoritesSection() {
  const t = useTranslation();
  const pages = usePages();
  const favorites = useFavoritePages();
  const reorder = useReorderFavorites(favorites);
  const expanded = useSidebarPrefs((s) => !s.collapsed.favorites);
  const setCollapsed = useSidebarPrefs((s) => s.setCollapsed);
  if (favorites.length === 0) return null;

  const move = (id: string, targetId: string, position: "before" | "after") => {
    reorder(id, targetId, position);
    flash(favoriteMotionId(id));
  };

  return (
    <div className="mt-4 px-2">
      <div className="pl-1">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setCollapsed("favorites", expanded)}
          className="flex items-center gap-1 rounded-md px-1 py-0.5 text-[11px] font-semibold tracking-wider text-faint uppercase hover:text-fg"
        >
          <ChevronRight data-open={expanded || undefined} className={`m-chevron size-3 ${expanded ? "rotate-90" : ""}`} />
          {t("navigation.favorites")}
        </button>
      </div>
      <Collapse open={expanded}>
        <Tree label={t("navigation.favorites")} className="mt-1 flex flex-col gap-px">
          {favorites.map((page, index) => (
            <FavoriteRow
              key={page.id}
              page={page}
              pages={pages}
              onDropFavorite={(id, position) => move(id, page.id, position)}
              onMove={(step) => {
                const target = favorites[index + step];
                if (target) move(page.id, target.id, step === 1 ? "after" : "before");
              }}
            />
          ))}
        </Tree>
      </Collapse>
    </div>
  );
}

/** Apart from the tree's drag type, so a favorite never lands in the tree or a tree page here. */
const FAVORITE_DRAG_TYPE = "application/x-revia-favorite";

/** The same page can also be in the tree; only the row that moved is tinted. */
const favoriteMotionId = (pageId: string) => `favorite:${pageId}`;

function FavoriteRow({
  page,
  pages,
  onDropFavorite,
  onMove,
}: {
  page: PageMeta;
  pages: PageMeta[];
  /** Another favorite was dropped on this row's upper or lower half. */
  onDropFavorite: (id: string, position: "before" | "after") => void;
  onMove: (step: 1 | -1) => void;
}) {
  const t = useTranslation();
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const [, toggleFavorite] = useFavorite(page.id);
  const { rowRef, menuHandle, menu, renaming, startRename, endRename, rename } = usePageRow(page, pages, onMove);
  const { label, untitled } = usePageLabel(page);
  const [drop, setDrop] = useState<"before" | "after" | null>(null);
  const flashing = useFlashing(favoriteMotionId(page.id));
  const active = params.pageId === page.id;

  const positionFor = (event: DragEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
  };

  return (
    <li role="none">
      <div
        ref={rowRef}
        role="treeitem"
        aria-label={label}
        aria-level={1}
        aria-selected={active}
        draggable={!renaming}
        onDragStart={(event) => {
          event.dataTransfer.setData(FAVORITE_DRAG_TYPE, page.id);
          event.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(FAVORITE_DRAG_TYPE)) return;
          event.preventDefault();
          setDrop(positionFor(event));
        }}
        onDragLeave={(event) => {
          // Moving onto a child of the row is not leaving it; the drop line keeps its place.
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          setDrop(null);
        }}
        onDrop={(event) => {
          setDrop(null);
          const id = event.dataTransfer.getData(FAVORITE_DRAG_TYPE);
          if (!id) return;
          event.preventDefault();
          if (id !== page.id) onDropFavorite(id, positionFor(event));
        }}
        onContextMenu={openContextMenu(menuHandle)}
        onClick={(event) => {
          // React bubbles clicks from this row's menu (rendered in a portal) through here too.
          if (renaming || !event.currentTarget.contains(event.target as Node)) return;
          void navigate({ to: "/p/$pageId", params: { pageId: page.id } });
        }}
        className={`group relative flex h-8 cursor-pointer items-center gap-1 rounded-control pr-1 pl-[6px] text-[13.5px] select-none -outline-offset-2 ${
          active ? "bg-panel-2 text-fg" : "text-muted hover:bg-hover hover:text-fg"
        } ${flashing ? "m-flash" : ""}`}
      >
        {drop && <DropLine position={drop} />}
        {/* Same slot as the page tree's expand chevron, so icons line up with Pages. */}
        <span aria-hidden className="size-5 shrink-0" />
        <span className="grid size-5 shrink-0 place-items-center">
          <PageIcon page={page} />
        </span>
        {renaming ? (
          <RenameInput initial={page.title} onDone={rename} onCancel={endRename} />
        ) : (
          <span className={`min-w-0 flex-1 truncate ${untitled ? "text-faint" : ""}`} onDoubleClick={startRename}>
            {label}
          </span>
        )}
        {!renaming && (
          <span className="hidden shrink-0 items-center group-hover:flex has-[[aria-expanded=true]]:flex">
            <RowMenu handleRef={menuHandle}>{menu.items}</RowMenu>
            <button
              type="button"
              data-tooltip={t("pages.removeFavorite")}
              aria-label={t("pages.removeFavorite")}
              onClick={(event) => {
                event.stopPropagation();
                toggleFavorite();
              }}
              className="grid size-6 shrink-0 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
            >
              <Star className="size-3.5 fill-current" />
            </button>
          </span>
        )}
      </div>

      {menu.dialogs}
    </li>
  );
}

/** Collapsible list of page templates with a button that creates an empty one. */
function TemplatesSection({ templates }: { templates: ReturnType<typeof pageTemplatesOf> }) {
  const t = useTranslation();
  const navigate = useNavigate();
  const pages = usePages();
  const expanded = useSidebarPrefs((s) => !s.collapsed.templates);
  const setCollapsed = useSidebarPrefs((s) => s.setCollapsed);

  const addTemplate = () => {
    const id = markCreated(createPageTemplate());
    setCollapsed("templates", false);
    void navigate({ to: "/p/$pageId", params: { pageId: id } });
  };

  return (
    <div className="mt-4">
      <div className="flex items-center justify-between pr-1 pl-1">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setCollapsed("templates", expanded)}
          className="flex items-center gap-1 rounded-md px-1 py-0.5 text-[11px] font-semibold tracking-wider text-faint uppercase hover:text-fg"
        >
          <ChevronRight data-open={expanded || undefined} className={`m-chevron size-3 ${expanded ? "rotate-90" : ""}`} />
          {t("templates.list")}
        </button>
        <button
          type="button"
          data-tooltip={t("templates.new")}
          aria-label={t("templates.newPage")}
          onClick={addTemplate}
          className="grid size-6 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
        >
          <Plus className="size-4" />
        </button>
      </div>
      <Collapse open={expanded}>
        {templates.length > 0 ? (
          <Tree label={t("templates.list")} className="flex flex-col gap-px">
            {templates.map((template) => (
              <TreeNode key={template.id} page={template} pages={pages} depth={0} />
            ))}
          </Tree>
        ) : (
          <p className="px-2.5 py-1 text-[12.5px] text-faint">{t("templates.empty")}</p>
        )}
      </Collapse>
    </div>
  );
}

function FooterLink({ to, label, icon }: { to: "/archive" | "/trash"; label: string; icon: ReactNode }) {
  return (
    <Link
      to={to}
      className="flex items-center gap-2.5 rounded-control px-2.5 py-1 text-[13px] text-muted hover:bg-hover hover:text-fg"
      activeProps={{ className: "bg-panel-2 !text-fg" }}
    >
      {icon}
      {label}
    </Link>
  );
}

/** Inbox nav item with the unread count; only in a teamspace while signed in. */
function InboxLink() {
  const t = useTranslation();
  const visible = useSession((s) => s.activeRepoId !== null && s.user !== null);
  const { unread } = useInbox();
  if (!visible) return null;
  return (
    <Popover
      placement="right-start"
      className="p-0"
      trigger={(props, open) => (
        <button
          type="button"
          {...props}
          data-inbox-trigger
          className={`flex w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-[13.5px] hover:bg-hover hover:text-fg ${
            open ? "bg-panel-2 text-fg" : "text-muted"
          }`}
        >
          <InboxIcon className="size-4" />
          <span className="flex-1">{t("navigation.inbox")}</span>
          {unread > 0 && (
            <span className="rounded-full bg-accent px-1.5 text-[11px] leading-4.5 font-medium text-on-accent">{unread > 99 ? "99+" : unread}</span>
          )}
        </button>
      )}
    >
      {(close) => <InboxPanel onNavigate={close} />}
    </Popover>
  );
}

/** Link to the assigned open cards; like the Inbox, only in a teamspace while signed in. */
function MyTasksLink() {
  const t = useTranslation();
  const visible = useSession((s) => s.activeRepoId !== null && s.user !== null);
  if (!visible) return null;
  return (
    <Link
      to="/tasks"
      className="flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-[13.5px] text-muted hover:bg-hover hover:text-fg"
      activeProps={{ className: "bg-panel-2 !text-fg" }}
    >
      <ListTodo className="size-4" />
      {t("navigation.myTasks")}
    </Link>
  );
}

/** Signed-in GitHub account with sign-out, or a sign-in button. */
function AccountRow() {
  const t = useTranslation();
  const user = useSession((s) => s.user);
  const [signingIn, setSigningIn] = useState(false);

  if (!user) {
    return (
      <>
        <button
          type="button"
          onClick={() => setSigningIn(true)}
          data-tooltip={t("auth.signIn.withGitHub")}
          className="flex min-w-0 items-center gap-2 rounded-control border border-line bg-panel px-2.5 py-1.5 text-[13px] text-muted hover:text-fg"
        >
          <LogIn className="size-3.5 shrink-0" />
          <span className="truncate">{t("auth.signIn.withGitHub")}</span>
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
            signOut().catch((error: unknown) => {
              console.error("Sign-out failed", error);
              showError(t("auth.signOut.failed"));
            });
          }}
        >
          <LogOut className="size-3.5" /> {t("auth.signOut.title")}
        </MenuItem>
      )}
    </Popover>
  );
}

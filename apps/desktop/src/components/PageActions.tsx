import { Check, MoreHorizontal, MoveHorizontal, Star } from "lucide-react";
import { extractPageText, type PageMeta } from "@revia/core";
import { actionHint } from "../lib/actions";
import { useAppearance } from "../lib/appearance";
import { useFavorite } from "../lib/favorites";
import { useLocale, useTranslation } from "../lib/i18n";
import { useMembers } from "../lib/members";
import { usePageDoc } from "../lib/page-doc";
import { currentUserId } from "../lib/session";
import { usePageMenu } from "./PageMenu";
import { MenuItem, MenuSeparator, Popover } from "./ui/Popover";

const button = "grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg aria-expanded:bg-hover";

/** The favourite star and "…" menu at the right of a page header. */
export function PageActions({ page, pages }: { page: PageMeta; pages: PageMeta[] }) {
  const t = useTranslation();
  const menu = usePageMenu(page, pages);
  const [favorite, toggleFavorite] = useFavorite(page.id);
  const pageWidth = useAppearance((s) => s.pageWidth);
  const setPageWidth = useAppearance((s) => s.setPageWidth);
  const full = pageWidth === "full";
  // Boards, tables and whiteboards always use the full width.
  const hasWidth = page.kind !== "database" && !page.whiteboard;
  const favoriteLabel = favorite ? t("pages.removeFavorite") : t("pages.addFavorite");

  return (
    <span className="ml-2 flex shrink-0 items-center">
      {!page.isTemplate && !page.folder && (
        <button type="button" onClick={toggleFavorite} data-tooltip={favoriteLabel} data-tooltip-keys={actionHint("page.toggleFavorite")} aria-label={favoriteLabel} aria-pressed={favorite} className={button}>
          <Star className={`size-4 ${favorite ? "fill-current text-accent" : ""}`} />
        </button>
      )}
      <Popover
        placement="bottom-end"
        trigger={(props) => (
          <button type="button" {...props} data-tooltip={t("common.more")} aria-label={t("common.moreActions")} className={button}>
            <MoreHorizontal className="size-4" />
          </button>
        )}
      >
        {(close) => (
          <div className="w-60">
            {hasWidth && (
              <>
                {/* The same per-device setting as Settings > Appearance, for all document pages. */}
                <MenuItem onClick={() => setPageWidth(full ? "default" : "full")}>
                  <MoveHorizontal className="size-3.5 text-muted" />
                  <span className="flex-1">{t("pages.fullWidth")}</span>
                  {full && <Check className="size-3.5 text-muted" />}
                </MenuItem>
                <MenuSeparator />
              </>
            )}
            {menu.items(close)}
            <MenuSeparator />
            <PageInfo page={page} />
          </div>
        )}
      </Popover>
      {menu.dialogs}
    </span>
  );
}

/** When the page was made and last changed, and how long its text is. */
function PageInfo({ page }: { page: PageMeta }) {
  const t = useTranslation();
  const locale = useLocale();
  const members = useMembers();
  const name = (id: string) =>
    id === currentUserId() ? t("common.you") : (members.find((m) => String(m.id) === id)?.login ?? t("common.someone"));
  const date = (at: number) => new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  // A database, folder or whiteboard has no text to count.
  const hasText = page.kind === "page" && !page.folder && !page.whiteboard;

  return (
    <div className="px-2.5 py-1.5 text-[12px] leading-relaxed text-faint">
      {/* Only synced teamspaces record changes. */}
      {page.updatedAt !== undefined && (
        <p>
          {page.updatedBy === undefined
            ? t("pageInfo.edited", { date: date(page.updatedAt) })
            : t("pageInfo.editedBy", { date: date(page.updatedAt), name: name(page.updatedBy) })}
        </p>
      )}
      <p>{t("pageInfo.created", { date: date(page.createdAt) })}</p>
      {hasText && <TextCounts pageId={page.id} />}
    </div>
  );
}

function TextCounts({ pageId }: { pageId: string }) {
  const t = useTranslation();
  const doc = usePageDoc(pageId);
  if (!doc) return null;
  const { text } = extractPageText(doc.doc.getXmlFragment("content"));
  // Runs of letters and digits; an apostrophe or hyphen inside a word does not split it.
  const words = text.match(/[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu)?.length ?? 0;
  // Code points, without the line breaks that separate blocks.
  const characters = [...text.replace(/\n/g, "")].length;
  return (
    <p>
      {t("pageInfo.words", { count: words })} · {t("pageInfo.characters", { count: characters })}
    </p>
  );
}

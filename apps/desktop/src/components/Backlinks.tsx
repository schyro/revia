import { Link } from "@tanstack/react-router";
import { useBacklinks } from "../lib/backlinks";
import { PageIcon } from "./PageIcon";
import { useTranslation } from "../lib/i18n";

/** Pages that mention this page. Renders nothing when there are none. */
export function Backlinks({ pageId }: { pageId: string }) {
  const t = useTranslation();
  const sources = useBacklinks(pageId);
  if (sources.length === 0) return null;
  return (
    <section aria-label={t("pages.backlinks")} className="mt-16 border-t border-line pt-4">
      <h2 className="mb-1 px-2 text-[12px] font-medium text-faint">
        {t("pages.backlinks")} <span className="ml-1">{sources.length}</span>
      </h2>
      <ul className="flex flex-col gap-px">
        {sources.map((source) => (
          <li key={source.id}>
            <Link
              to="/p/$pageId"
              params={{ pageId: source.id }}
              className="flex items-center gap-2.5 rounded-control px-2 py-1 text-[13.5px] text-muted hover:bg-hover hover:text-fg"
            >
              <PageIcon page={source} className="text-muted" />
              <span className="min-w-0 flex-1 truncate">{source.title || t("common.untitled")}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

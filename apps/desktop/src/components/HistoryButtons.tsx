import { ArrowLeft, ArrowRight } from "lucide-react";
import { actionHint } from "../lib/actions";
import { useHistoryNavigation } from "../lib/history-nav";
import { useTranslation } from "../lib/i18n";
import { useSidebarPrefs } from "../lib/sidebar-prefs";

const button = "grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:text-faint disabled:opacity-50";

/** The back and forward buttons of a page header. */
export function HistoryButtons() {
  const t = useTranslation();
  const { canGoBack, canGoForward, back, forward } = useHistoryNavigation();
  // A hidden sidebar leaves its "show" button just left of the header padding.
  const sidebarHidden = useSidebarPrefs((s) => s.hidden);

  return (
    <span className={`mr-2 flex shrink-0 items-center ${sidebarHidden ? "ml-1" : "-ml-1.5"}`}>
      <button type="button" disabled={!canGoBack} onClick={back} data-tooltip={t("navigation.goBack")} data-tooltip-keys={actionHint("nav.back")} aria-label={t("navigation.goBack")} className={button}>
        <ArrowLeft className="size-4" />
      </button>
      <button type="button" disabled={!canGoForward} onClick={forward} data-tooltip={t("navigation.goForward")} data-tooltip-keys={actionHint("nav.forward")} aria-label={t("navigation.goForward")} className={button}>
        <ArrowRight className="size-4" />
      </button>
    </span>
  );
}

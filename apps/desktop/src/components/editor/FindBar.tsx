import { useEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { actionHint } from "../../lib/actions";
import { useTranslation } from "../../lib/i18n";
import { useFindShortcuts, type FindAction } from "../../lib/find-shortcuts";
import type { EditorHandle } from "../Editor";
import type { FindController } from "./findInPage";

/** Menus and dialogs that take Escape before the find bar does. */
const ESCAPE_FIRST = ".m-dialog, .bn-suggestion-menu, .revia-mention-menu, [data-floating-ui-portal] [data-menu]";

const button = "grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg disabled:opacity-40";

/**
 * Find bar for one editor, pinned to the top right of its scroll area. Render it as the
 * first child of the scrolled content.
 */
export function FindBar({ editorRef }: { editorRef: RefObject<EditorHandle | null> }) {
  const t = useTranslation();
  const [controller, setController] = useState<FindController | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState({ count: 0, current: 0 });
  const anchor = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const open = (next: FindController) => {
    anchor.current = next.anchor();
    const selected = next.selectedText();
    if (selected) setQuery(selected);
    setController(next);
    // Already mounted when the bar was open; otherwise autoFocus takes it.
    inputRef.current?.focus();
    inputRef.current?.select();
  };

  const close = () => {
    controller?.close();
    setController(null);
  };

  const handle = (action: FindAction) => {
    const target = editorRef.current?.find();
    if (!target) return false;
    // A bar in a side panel only answers while the panel has the focus; otherwise the
    // board or table behind it does.
    const panel = rootRef.current?.closest("aside");
    const focused = document.activeElement;
    if (panel && focused !== document.body && !panel.contains(focused)) return false;
    // A different controller means the editor was recreated.
    if (action === "open" || controller !== target) open(target);
    else target.step(action === "next" ? 1 : -1);
    return true;
  };
  useFindShortcuts(handle);

  useEffect(() => {
    if (!controller) return;
    const update = () => {
      const next = controller.status();
      setStatus((previous) => (previous.count === next.count && previous.current === next.current ? previous : next));
    };
    const unsubscribe = controller.subscribe(update);
    controller.search(query, anchor.current);
    update();
    return unsubscribe;
  }, [controller, query]);

  const latestClose = useRef(close);
  latestClose.current = close;
  useEffect(() => {
    if (!controller) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || document.querySelector(ESCAPE_FIRST)) return;
      const scope = rootRef.current?.closest("aside") ?? rootRef.current?.parentElement;
      if (event.target !== document.body && !scope?.contains(event.target as Node)) return;
      // Capturing, so that a side panel around the editor stays open.
      event.preventDefault();
      event.stopPropagation();
      latestClose.current();
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [controller]);

  return (
    <div ref={rootRef} className="pointer-events-none sticky top-0 z-20 h-0">
      {controller && (
        <div
          role="search"
          aria-label={t("find.label")}
          // Not a blank click that should move the caret into the editor.
          onMouseDown={(event) => event.stopPropagation()}
          className="pointer-events-auto absolute top-2 right-4 flex items-center gap-1 rounded-control border border-line-strong bg-panel-2 py-1 pr-1 pl-2.5 shadow-card"
        >
          <input
            ref={inputRef}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              controller.step(event.shiftKey ? -1 : 1);
            }}
            placeholder={t("find.placeholder")}
            aria-label={t("find.label")}
            className="w-48 bg-transparent text-[13px] outline-none placeholder:text-faint"
          />
          <span aria-live="polite" className="min-w-16 text-right text-[12px] whitespace-nowrap text-faint tabular-nums">
            {query && (status.count > 0 ? t("find.count", { current: status.current, total: status.count }) : t("find.noResults"))}
          </span>
          {/* Keeps the focus in the input, so Enter still steps after a click. */}
          <span className="flex" onMouseDown={(event) => event.preventDefault()}>
            <button type="button" disabled={status.count === 0} onClick={() => controller.step(-1)} data-tooltip={t("find.previous")} data-tooltip-keys={actionHint("find.previous")} aria-label={t("find.previous")} className={button}>
              <ChevronUp className="size-3.5" />
            </button>
            <button type="button" disabled={status.count === 0} onClick={() => controller.step(1)} data-tooltip={t("find.next")} data-tooltip-keys={actionHint("find.next")} aria-label={t("find.next")} className={button}>
              <ChevronDown className="size-3.5" />
            </button>
            <button type="button" onClick={close} data-tooltip={t("common.close")} aria-label={t("common.close")} className={button}>
              <X className="size-3.5" />
            </button>
          </span>
        </div>
      )}
    </div>
  );
}

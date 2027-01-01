import type * as Y from "yjs";
import { Bot, X } from "lucide-react";
import { dismissAgentEdit, undoAgentEdit, useAgentEdited } from "../../lib/mcp/agent-history";
import { useTranslation } from "../../lib/i18n";
import { showToast } from "../../lib/toast";

/** Says that an AI agent edited the page and offers to take its last edit back. */
export function AgentEditNotice({ doc }: { doc: Y.Doc }) {
  const t = useTranslation();
  if (!useAgentEdited(doc)) return null;
  const undo = () => {
    if (undoAgentEdit(doc)?.kept) showToast({ message: t("editor.agentEdit.kept") });
  };
  return (
    // Sticky, so it is seen on a long page that is scrolled down.
    <div role="status" className="sticky top-2 z-10 mb-3 flex items-center gap-2 rounded-control border border-line-strong bg-panel py-1 pr-1 pl-2.5 text-[12.5px] shadow-card">
      <Bot className="size-3.5 shrink-0 text-accent" />
      <span className="min-w-0 flex-1 truncate text-muted">{t("editor.agentEdit.message")}</span>
      <button type="button" onClick={undo} className="shrink-0 rounded-control px-2 py-1 font-semibold text-accent hover:bg-hover">
        {t("editor.agentEdit.undo")}
      </button>
      <button
        type="button"
        onClick={() => dismissAgentEdit(doc)}
        aria-label={t("common.dismiss")}
        className="grid size-6 shrink-0 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

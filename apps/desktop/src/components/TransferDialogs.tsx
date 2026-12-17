import { useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { hasSubpages, type PageMeta } from "@revia/core";
import { usePages } from "../lib/workspace";
import { useMembers } from "../lib/members";
import { markCreated } from "../lib/motion";
import { setExpanded } from "../lib/tree-expanded";
import { ImportError } from "../lib/transfer/import";
import { withTaskbarProgress } from "../lib/taskbar";
import { exportPage, importFiles, readPickedFiles } from "../lib/transfer/app";
import { CheckBox } from "./ui/CheckBox";
import { Dialog, PrimaryButton, SecondaryButton } from "./ui/Dialog";
import { useTranslation } from "../lib/i18n";

const FORMATS = [
  { value: "markdown", label: "Markdown", hintKey: "transfer.formatHint.markdown" },
  { value: "html", label: "HTML", hintKey: "transfer.formatHint.html" },
  { value: "pdf", label: "PDF", hintKey: "transfer.formatHint.pdf" },
] as const;

/** Asks for a format (and whether to include subpages) and exports a page. */
export function ExportDialog({ page, open, onClose }: { page: PageMeta; open: boolean; onClose: () => void }) {
  const t = useTranslation();
  const pages = usePages();
  const members = useMembers();
  const [format, setFormat] = useState<(typeof FORMATS)[number]["value"]>("markdown");
  const [includeSubpages, setIncludeSubpages] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isFolder = page.folder === true;
  // A database always exports its rows; a folder has nothing but its pages.
  const askSubpages = page.kind === "page" && !isFolder && hasSubpages(pages, page.id);

  const close = () => {
    if (busy) return;
    setError(null);
    onClose();
  };

  const run = () => {
    setBusy(true);
    setError(null);
    withTaskbarProgress(exportPage(page.id, { format, includeSubpages: isFolder || (askSubpages && includeSubpages), members }))
      .then(() => {
        setBusy(false);
        onClose();
      })
      .catch((reason: unknown) => {
        console.error("Could not export the page", reason);
        setBusy(false);
        setError(t("transfer.exportFailed"));
      });
  };

  return (
    <Dialog open={open} onClose={close} title={t("transfer.export")}>
      <div role="radiogroup" aria-label={t("transfer.format")} className="grid grid-cols-3 gap-1 rounded-[10px] border border-line p-1">
        {FORMATS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={format === option.value}
            onClick={() => setFormat(option.value)}
            className={`rounded-md px-2 py-1.5 text-[13px] ${format === option.value ? "bg-hover font-semibold text-fg" : "text-muted hover:text-fg"}`}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p className="mt-2 min-h-[2.6em] text-[12.5px] text-muted">{t(FORMATS.find((f) => f.value === format)!.hintKey)}</p>
      {askSubpages && (
        <label className="mt-3 flex w-fit items-center gap-2 text-[13.5px] select-none">
          <CheckBox checked={includeSubpages} onClick={() => setIncludeSubpages(!includeSubpages)} />
          {t("transfer.includeSubpages")}
        </label>
      )}
      {error && <p className="mt-3 text-[13px] text-danger">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <SecondaryButton onClick={close} disabled={busy}>
          {t("common.cancel")}
        </SecondaryButton>
        <PrimaryButton onClick={run} disabled={busy}>
          {busy ? t("transfer.exporting") : t("transfer.export")}
        </PrimaryButton>
      </div>
    </Dialog>
  );
}

/**
 * A hidden file picker for imports. `pick(parentId)` opens it; the chosen files become
 * pages below `parentId` (null = top level), and the first new page opens. `element`
 * must be rendered.
 */
export function useImportPicker(): { pick: (parentId: string | null) => void; element: ReactNode } {
  const t = useTranslation();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onChange = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const parentId = target.current;
    void readPickedFiles(files)
      .then((picked) => withTaskbarProgress(importFiles(picked, parentId)))
      .then((ids) => {
        if (parentId) setExpanded(parentId, true);
        for (const id of ids) markCreated(id);
        if (ids[0]) void navigate({ to: "/p/$pageId", params: { pageId: ids[0] } });
      })
      .catch((reason: unknown) => {
        if (!(reason instanceof ImportError)) console.error("Could not import the files", reason);
        setError(reason instanceof ImportError ? reason.message : t("transfer.importFailed"));
      })
      .finally(() => {
        if (input.current) input.current.value = "";
      });
  };

  const element = (
    <>
      <input
        ref={input}
        type="file"
        accept=".zip,.md,.markdown"
        multiple
        hidden
        data-import-input=""
        onChange={(event) => onChange(event.target.files)}
      />
      <Dialog open={error !== null} onClose={() => setError(null)} title={t("transfer.import")}>
        <p className="text-[13.5px] text-muted">{error}</p>
        <div className="mt-5 flex justify-end">
          <PrimaryButton onClick={() => setError(null)}>{t("common.ok")}</PrimaryButton>
        </div>
      </Dialog>
    </>
  );

  return {
    pick: (parentId) => {
      target.current = parentId;
      input.current?.click();
    },
    element,
  };
}

import { invoke, isTauri } from "@tauri-apps/api/core";
import type { ExportFile } from "./export";
import { translate } from "../i18n";

const FILTERS: Record<string, string> = { md: "Markdown", html: "HTML", pdf: "PDF", png: "PNG" };

/**
 * Saves an export: in the desktop app through the native save dialog (the Rust side picks
 * and writes the path), in a plain browser as a download. Resolves false when cancelled.
 */
export async function saveExport(file: ExportFile): Promise<boolean> {
  const ext = file.fileName.split(".").pop()?.toLowerCase() ?? "";
  if (isTauri()) {
    const filter = ext === "zip" ? translate("transfer.zipArchive") : FILTERS[ext] ?? translate("transfer.file");
    return invoke<boolean>("save_file", file.data, {
      headers: {
        "x-file-name": encodeURIComponent(file.fileName),
        "x-filter-name": encodeURIComponent(filter),
        "x-filter-ext": ext,
      },
    });
  }
  const url = URL.createObjectURL(new Blob([file.data as BlobPart], { type: file.mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

import { translate } from "../i18n";

/**
 * Opens the print dialog for a standalone HTML document, so the user can save it as a PDF.
 * The document renders in a sandboxed frame without scripts; the frame is removed after
 * printing.
 */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-same-origin allow-modals");
    frame.setAttribute("aria-hidden", "true");
    frame.dataset.exportPrint = "";
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    frame.onload = () => {
      const view = frame.contentWindow;
      if (!view) {
        frame.remove();
        reject(new Error(translate("transfer.printLoadFailed")));
        return;
      }
      // Images may still be loading; give them a moment before the print snapshot.
      setTimeout(() => {
        try {
          view.focus();
          view.print();
          resolve();
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        } finally {
          // print() blocks until the dialog closes in most engines; remove later anyway.
          setTimeout(() => frame.remove(), 60_000);
        }
      }, 300);
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

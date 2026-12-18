import { translate } from "./i18n";
import { showToast } from "./toast";
import { recordedUndo } from "./undo";

/**
 * Runs `action`, which records in the undo history `scopeId`, and says so in a toast
 * with an Undo button. Undo replays that very history entry. When later edits lie on top
 * of it, `revert` reverses this change alone, so Undo never takes back something else.
 */
export function withUndoToast(scopeId: string, message: string, action: () => void, revert: () => void): void {
  const undo = recordedUndo(scopeId, action);
  if (!undo) return;
  showToast({
    message,
    action: {
      label: translate("toast.undo"),
      run: () => {
        if (!undo()) revert();
      },
    },
  });
}

import { Fragment } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { SettingsHeading } from "./controls";
import { useTranslation, type MessageKey } from "../../lib/i18n";

const isMac = /mac/i.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl";
const ALT = isMac ? "⌥" : "Alt";
const SHIFT = isMac ? "⇧" : "Shift";

/** One action; each entry of `keys` is an alternative combination, shown separated by "or". */
type Shortcut = { actionKey: MessageKey; keys: string[][] };

const GROUPS: { titleKey: MessageKey; shortcuts: Shortcut[] }[] = [
  {
    titleKey: "shortcuts.group.general",
    shortcuts: [
      { actionKey: "search.pages", keys: [[MOD, "K"], [MOD, "P"]] },
      { actionKey: "shortcuts.findInPage", keys: [[MOD, "F"]] },
      { actionKey: "find.next", keys: [["Enter"], [MOD, "G"], ["F3"]] },
      { actionKey: "find.previous", keys: [[SHIFT, "Enter"], [MOD, SHIFT, "G"], [SHIFT, "F3"]] },
      { actionKey: "shortcuts.openSettings", keys: [[MOD, ","]] },
      { actionKey: "shortcuts.toggleSidebar", keys: [[MOD, "\\"]] },
      { actionKey: "shortcuts.goBack", keys: [[ALT, "←"], [MOD, "["]] },
      { actionKey: "shortcuts.goForward", keys: [[ALT, "→"], [MOD, "]"]] },
      { actionKey: "pages.newPage", keys: [[MOD, "N"]] },
      { actionKey: "shortcuts.createSubpage", keys: [[MOD, SHIFT, "N"]] },
      { actionKey: "shortcuts.toggleInbox", keys: [[MOD, SHIFT, "I"]] },
      { actionKey: "shortcuts.openMyTasks", keys: [[MOD, SHIFT, "M"]] },
      { actionKey: "shortcuts.toggleFavorite", keys: [[MOD, SHIFT, "F"]] },
      { actionKey: "shortcuts.undo", keys: [[MOD, "Z"]] },
      { actionKey: "shortcuts.redo", keys: [[MOD, "Y"], [MOD, SHIFT, "Z"]] },
      // The app scale is the webview's zoom, which only the desktop app can set.
      ...(isTauri()
        ? [
            { actionKey: "shortcuts.changeAppScale", keys: [[MOD, "+"], [MOD, "−"]] },
            { actionKey: "shortcuts.resetAppScale", keys: [[MOD, "0"]] },
          ] satisfies Shortcut[]
        : []),
    ],
  },
  {
    titleKey: "shortcuts.group.sidebar",
    shortcuts: [
      { actionKey: "shortcuts.previousOrNextPage", keys: [["↑"], ["↓"]] },
      { actionKey: "shortcuts.expandOrFirstSubpage", keys: [["→"]] },
      { actionKey: "shortcuts.collapseOrParent", keys: [["←"]] },
      { actionKey: "shortcuts.firstOrLastPage", keys: [["Home"], ["End"]] },
      { actionKey: "shortcuts.openPage", keys: [["Enter"]] },
      { actionKey: "shortcuts.renamePage", keys: [["F2"]] },
      { actionKey: "shortcuts.trashPage", keys: [["Delete"]] },
      { actionKey: "shortcuts.openMenu", keys: [[SHIFT, "F10"], ["≣"]] },
      { actionKey: "shortcuts.jumpToPage", keys: [["A–Z"]] },
    ],
  },
  {
    titleKey: "shortcuts.group.databases",
    shortcuts: [
      { actionKey: "shortcuts.moveCursor", keys: [["↑"], ["↓"], ["←"], ["→"]] },
      { actionKey: "shortcuts.nextCell", keys: [["Tab"], [SHIFT, "Tab"]] },
      { actionKey: "shortcuts.editCell", keys: [["Enter"]] },
      { actionKey: "shortcuts.leaveCell", keys: [["Esc"]] },
      { actionKey: "shortcuts.selectRow", keys: [["Space"]] },
      { actionKey: "shortcuts.openRow", keys: [[MOD, "Enter"]] },
      { actionKey: "shortcuts.openCard", keys: [["Enter"]] },
      { actionKey: "shortcuts.moveCard", keys: [[MOD, SHIFT, "←"], [MOD, SHIFT, "→"]] },
      { actionKey: "shortcuts.reorderCard", keys: [[MOD, SHIFT, "↑"], [MOD, SHIFT, "↓"]] },
      { actionKey: "shortcuts.openMenu", keys: [[SHIFT, "F10"], ["≣"]] },
    ],
  },
  {
    titleKey: "shortcuts.group.editor",
    shortcuts: [
      { actionKey: "shortcuts.insertBlock", keys: [["/"]] },
      { actionKey: "shortcuts.mention", keys: [["@"]] },
      { actionKey: "editor.format.bold", keys: [[MOD, "B"]] },
      { actionKey: "editor.format.italic", keys: [[MOD, "I"]] },
      { actionKey: "editor.format.underline", keys: [[MOD, "U"]] },
      { actionKey: "editor.format.strikethrough", keys: [[MOD, SHIFT, "S"]] },
      { actionKey: "editor.format.inlineCode", keys: [[MOD, "E"]] },
      { actionKey: "editor.format.heading1", keys: [[MOD, ALT, "1"]] },
      { actionKey: "editor.format.heading2", keys: [[MOD, ALT, "2"]] },
      { actionKey: "editor.format.heading3", keys: [[MOD, ALT, "3"]] },
      { actionKey: "editor.format.bulletedList", keys: [[MOD, SHIFT, "8"]] },
      { actionKey: "editor.format.numberedList", keys: [[MOD, SHIFT, "7"]] },
      { actionKey: "editor.format.checklist", keys: [[MOD, SHIFT, "9"]] },
      { actionKey: "editor.format.toggleList", keys: [[MOD, SHIFT, "6"]] },
      { actionKey: "editor.format.codeBlock", keys: [[MOD, ALT, "C"]] },
      { actionKey: "editor.format.plainText", keys: [[MOD, ALT, "0"]] },
    ],
  },
  {
    titleKey: "shortcuts.group.panels",
    shortcuts: [{ actionKey: "shortcuts.closePanel", keys: [["Esc"]] }],
  },
];

function Key({ children }: { children: string }) {
  return (
    <kbd className="min-w-5 rounded border border-line bg-panel-2 px-1.5 text-center font-sans text-[12.5px] text-muted">
      {children}
    </kbd>
  );
}

/** Read-only reference of the app's keyboard shortcuts. */
export function ShortcutsSettings() {
  const t = useTranslation();
  return (
    <div>
      <SettingsHeading>{t("settings.shortcuts.heading")}</SettingsHeading>
      {GROUPS.map((group) => (
        <section key={group.titleKey} className="mt-5">
          <h3 className="text-[12px] font-semibold tracking-wider text-faint uppercase">{t(group.titleKey)}</h3>
          <div className="mt-1 divide-y divide-line">
            {group.shortcuts.map((shortcut) => (
              <div key={shortcut.actionKey} className="flex items-center justify-between gap-6 py-2">
                <span className="text-[14px] text-fg">{t(shortcut.actionKey)}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {shortcut.keys.map((combo, index) => (
                    <Fragment key={index}>
                      {index > 0 && <span className="text-[12.5px] text-faint">{t("common.or")}</span>}
                      <span className="flex gap-1">
                        {combo.map((key) => (
                          <Key key={key}>{key}</Key>
                        ))}
                      </span>
                    </Fragment>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

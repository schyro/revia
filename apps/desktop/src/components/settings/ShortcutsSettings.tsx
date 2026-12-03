import { Fragment } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { SettingsHeading } from "./controls";

const isMac = /mac/i.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl";
const ALT = isMac ? "⌥" : "Alt";
const SHIFT = isMac ? "⇧" : "Shift";

/** One action; each entry of `keys` is an alternative combination, shown separated by "or". */
type Shortcut = { action: string; keys: string[][] };

const GROUPS: { title: string; shortcuts: Shortcut[] }[] = [
  {
    title: "General",
    shortcuts: [
      { action: "Search pages", keys: [[MOD, "K"], [MOD, "P"]] },
      { action: "Open settings", keys: [[MOD, ","]] },
      { action: "Hide or show the sidebar", keys: [[MOD, "\\"]] },
      { action: "New page", keys: [[MOD, "N"]] },
      { action: "New subpage in the open page", keys: [[MOD, SHIFT, "N"]] },
      { action: "Open or close the Inbox", keys: [[MOD, SHIFT, "I"]] },
      { action: "Open My tasks", keys: [[MOD, SHIFT, "M"]] },
      { action: "Add or remove the open page from Favorites", keys: [[MOD, SHIFT, "F"]] },
      { action: "Undo", keys: [[MOD, "Z"]] },
      { action: "Redo", keys: [[MOD, "Y"], [MOD, SHIFT, "Z"]] },
      // The app scale is the webview's zoom, which only the desktop app can set.
      ...(isTauri()
        ? [
            { action: "Make the app larger or smaller", keys: [[MOD, "+"], [MOD, "−"]] },
            { action: "Reset the app scale", keys: [[MOD, "0"]] },
          ]
        : []),
    ],
  },
  {
    title: "Sidebar",
    shortcuts: [
      { action: "Previous or next page", keys: [["↑"], ["↓"]] },
      { action: "Expand, or go to the first subpage", keys: [["→"]] },
      { action: "Collapse, or go to the parent", keys: [["←"]] },
      { action: "First or last page", keys: [["Home"], ["End"]] },
      { action: "Open the page", keys: [["Enter"]] },
    ],
  },
  {
    title: "Editor",
    shortcuts: [
      { action: "Insert a block", keys: [["/"]] },
      { action: "Mention a page or person", keys: [["@"]] },
      { action: "Bold", keys: [[MOD, "B"]] },
      { action: "Italic", keys: [[MOD, "I"]] },
      { action: "Underline", keys: [[MOD, "U"]] },
      { action: "Strikethrough", keys: [[MOD, SHIFT, "S"]] },
      { action: "Inline code", keys: [[MOD, "E"]] },
      { action: "Heading 1", keys: [[MOD, ALT, "1"]] },
      { action: "Heading 2", keys: [[MOD, ALT, "2"]] },
      { action: "Heading 3", keys: [[MOD, ALT, "3"]] },
      { action: "Bulleted list", keys: [[MOD, SHIFT, "8"]] },
      { action: "Numbered list", keys: [[MOD, SHIFT, "7"]] },
      { action: "Checklist", keys: [[MOD, SHIFT, "9"]] },
      { action: "Toggle list", keys: [[MOD, SHIFT, "6"]] },
      { action: "Code block", keys: [[MOD, ALT, "C"]] },
      { action: "Plain text", keys: [[MOD, ALT, "0"]] },
    ],
  },
  {
    title: "Panels",
    shortcuts: [{ action: "Close a dialog, menu or side panel", keys: [["Esc"]] }],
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
  return (
    <div>
      <SettingsHeading>Keyboard shortcuts</SettingsHeading>
      {GROUPS.map((group) => (
        <section key={group.title} className="mt-5">
          <h3 className="text-[12px] font-semibold tracking-wider text-faint uppercase">{group.title}</h3>
          <div className="mt-1 divide-y divide-line">
            {group.shortcuts.map((shortcut) => (
              <div key={shortcut.action} className="flex items-center justify-between gap-6 py-2">
                <span className="text-[14px] text-fg">{shortcut.action}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {shortcut.keys.map((combo, index) => (
                    <Fragment key={index}>
                      {index > 0 && <span className="text-[12.5px] text-faint">or</span>}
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

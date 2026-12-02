import { useState } from "react";
import { Check, X } from "lucide-react";
import { optionColors, type PageMeta } from "@revia/core";
import { pageIconNames, pageIcons } from "../lib/page-icons";
import { colorHex } from "./database/meta";

/** A change to a page's icon fields; `undefined` clears a field (see `updatePage`). */
export type IconPatch = { icon?: string; iconName?: string; color?: string };

/** Patch that selects a built-in icon (clears the emoji). */
export const pageIconPatch = {
  builtIn: (iconName: string): IconPatch => ({ iconName, icon: undefined }),
  emoji: (icon: string): IconPatch => ({ icon, iconName: undefined }),
  color: (color: string | undefined): IconPatch => ({ color }),
  remove: (): IconPatch => ({ icon: undefined, iconName: undefined }),
};

const emojiGroups: { label: string; emoji: string[] }[] = [
  {
    label: "Smileys",
    emoji: "😀 😄 😁 😅 😂 🙂 😉 😊 😍 😎 🤔 😴 🥳 😇 🤓 😮 😢 😡 🤯 🙌 👍 👏 🙏 💪 👀 🧠".split(" "),
  },
  {
    label: "Objects",
    emoji: "📄 📝 📚 📖 📌 📎 📅 🗓️ 📊 📈 📁 📂 🗂️ 💼 💡 🔧 🔨 ⚙️ 🔑 🔒 📧 💬 📞 💻 🖥️ 📱 🎧 🎮 📷 🎬 🎨 🛒 💰 🎁 🧾 🧪 🔬 🚀".split(" "),
  },
  {
    label: "Nature",
    emoji: "🌱 🌳 🌲 🌴 🌸 🌻 🍀 🍁 🌍 🌙 ☀️ ⭐ ⚡ 🔥 💧 ❄️ 🌈 ☁️ 🐶 🐱 🦊 🐻 🐼 🦁 🐝 🦋 🐢 🐙".split(" "),
  },
  {
    label: "Food & travel",
    emoji: "🍎 🍕 🍔 🍣 🍰 ☕ 🍺 🏠 🏢 🏫 🏥 ✈️ 🚗 🚲 ⛵ 🏖️ ⛰️ 🗺️ 🧭 ⚽ 🏀 🎯 🏆 🎵".split(" "),
  },
  {
    label: "Symbols",
    emoji: "❤️ 🧡 💛 💚 💙 💜 🖤 ✅ ❌ ⚠️ ❓ ❗ ➕ ➖ ✔️ 🔔 🔖 🏷️ ♻️ 🔴 🟠 🟡 🟢 🔵 🟣 ⬛ ⬜ 🔶 🔷".split(" "),
  },
];

type Tab = "icons" | "emoji";

/**
 * Icon chooser for a page or folder, meant to live inside a `Popover`. Reports
 * changes as patches for `updatePage`; the caller applies them (and undo scope).
 */
export function IconPicker({
  page,
  onChange,
  onClose,
}: {
  page: Pick<PageMeta, "icon" | "iconName" | "color">;
  onChange: (patch: IconPatch) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(page.icon && !page.iconName ? "emoji" : "icons");
  const [query, setQuery] = useState("");
  const [typed, setTyped] = useState("");

  const tint = page.color ? colorHex(page.color) : undefined;
  const q = query.trim().toLowerCase();
  const names = q ? pageIconNames.filter((name) => name.replace(/-/g, " ").includes(q)) : pageIconNames;

  const pickTyped = () => {
    const value = typed.trim();
    if (!value) return;
    onChange(pageIconPatch.emoji(value));
    setTyped("");
    onClose();
  };

  return (
    <div className="w-[300px] p-2">
      <div className="mb-2 flex items-center gap-1">
        {(["icons", "emoji"] as const).map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-[8px] px-2.5 py-1 text-[13px] hover:bg-hover ${tab === id ? "bg-hover text-fg" : "text-muted"}`}
          >
            {id === "icons" ? "Icons" : "Emoji"}
          </button>
        ))}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => {
            onChange(pageIconPatch.remove());
            onClose();
          }}
          className="flex items-center gap-1 rounded-[8px] px-2 py-1 text-[12.5px] text-muted hover:bg-hover hover:text-fg"
        >
          <X className="size-3.5" /> Remove
        </button>
      </div>

      {tab === "icons" ? (
        <>
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter icons"
            aria-label="Filter icons"
            className="mb-2 w-full rounded-control border border-line bg-transparent px-2 py-1 text-[13px] outline-none placeholder:text-faint focus:border-line-strong"
          />
          <div className="mb-2 flex items-center gap-1.5 px-0.5">
            <button
              type="button"
              title="Default color"
              aria-label="Default color"
              onClick={() => onChange(pageIconPatch.color(undefined))}
              className={`grid size-5 place-items-center rounded-full border border-line-strong text-muted ${!page.color ? "ring-2 ring-accent/60" : ""}`}
            >
              <X className="size-3" />
            </button>
            {optionColors.map((color) => (
              <button
                key={color}
                type="button"
                title={color}
                aria-label={color}
                onClick={() => onChange(pageIconPatch.color(color))}
                style={{ backgroundColor: colorHex(color) }}
                className={`grid size-5 place-items-center rounded-full text-white ${page.color === color ? "ring-2 ring-accent/60 ring-offset-1 ring-offset-panel-2" : ""}`}
              >
                {page.color === color && <Check className="size-3" />}
              </button>
            ))}
          </div>
          <div className="grid max-h-56 grid-cols-8 gap-0.5 overflow-y-auto">
            {names.map((name) => {
              const Icon = pageIcons[name]!;
              const selected = page.iconName === name;
              return (
                <button
                  key={name}
                  type="button"
                  title={name.replace(/-/g, " ")}
                  aria-label={name}
                  onClick={() => {
                    onChange(pageIconPatch.builtIn(name));
                    onClose();
                  }}
                  className={`grid size-8 place-items-center rounded-[8px] hover:bg-hover ${selected ? "bg-hover" : ""}`}
                >
                  <Icon className="size-[18px]" style={{ color: tint }} />
                </button>
              );
            })}
          </div>
          {names.length === 0 && <p className="py-4 text-center text-[13px] text-faint">No matching icons.</p>}
        </>
      ) : (
        <>
          <div className="mb-2 flex gap-1.5">
            <input
              autoFocus
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  pickTyped();
                }
              }}
              placeholder="Type or paste an emoji"
              aria-label="Emoji"
              className="min-w-0 flex-1 rounded-control border border-line bg-transparent px-2 py-1 text-[13px] outline-none placeholder:text-faint focus:border-line-strong"
            />
            <button
              type="button"
              onClick={pickTyped}
              disabled={!typed.trim()}
              className="rounded-control border border-line px-2.5 text-[13px] text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
            >
              Use
            </button>
          </div>
          <div className="max-h-64 overflow-y-auto">
            {emojiGroups.map((group) => (
              <div key={group.label} className="mb-1">
                <div className="px-0.5 pt-1 pb-0.5 text-[11px] font-semibold tracking-wider text-faint uppercase">{group.label}</div>
                <div className="grid grid-cols-8 gap-0.5">
                  {group.emoji.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        onChange(pageIconPatch.emoji(emoji));
                        onClose();
                      }}
                      className={`grid size-8 place-items-center rounded-[8px] text-[18px] leading-none hover:bg-hover ${page.icon === emoji && !page.iconName ? "bg-hover" : ""}`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

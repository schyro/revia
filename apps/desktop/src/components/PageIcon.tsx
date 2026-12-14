import type { CSSProperties } from "react";
import { CalendarDays, FileText, Folder, FolderOpen, Presentation, SquareKanban } from "lucide-react";
import type { PageMeta } from "@revia/core";
import { pageIcons } from "../lib/page-icons";
import { colorHex } from "./database/meta";

type IconPage = Pick<PageMeta, "icon" | "iconName" | "color" | "kind" | "folder" | "whiteboard"> & { meeting?: unknown };

/**
 * A page's icon: its built-in icon (tinted by `color`), else its emoji, else the
 * default for its kind. `size` is the box in px; emoji scale with it. `fallback`
 * false renders nothing when the page has no icon of its own.
 */
export function PageIcon({
  page,
  size = 16,
  open = false,
  fallback = true,
  className = "",
}: {
  page: IconPage;
  size?: number;
  /** Folders show an open folder by default when expanded. */
  open?: boolean;
  fallback?: boolean;
  className?: string;
}) {
  const box: CSSProperties = { width: size, height: size };
  const tint: CSSProperties | undefined = page.color ? { color: colorHex(page.color) } : undefined;

  const Named = page.iconName ? pageIcons[page.iconName] : undefined;
  if (Named) {
    return <Named aria-hidden style={{ ...box, ...tint }} className={`shrink-0 ${className}`} />;
  }
  if (page.icon) {
    // Emoji fonts advance wider than the box (Segoe UI Emoji: ~1.37em). A grid
    // track would overflow to the right only; flex centering overflows evenly.
    return (
      <span
        aria-hidden
        style={{ ...box, fontSize: size * 0.9 }}
        className={`flex shrink-0 items-center justify-center leading-none ${className}`}
      >
        {page.icon}
      </span>
    );
  }
  if (!fallback) return null;
  const Default = page.folder ? (open ? FolderOpen : Folder) : page.kind === "database" ? SquareKanban : page.whiteboard ? Presentation : page.meeting ? CalendarDays : FileText;
  return <Default aria-hidden style={{ ...box, ...tint }} className={`shrink-0 ${className}`} />;
}

/** True when the page has an icon of its own (emoji or built-in). */
export function hasOwnIcon(page: IconPage): boolean {
  return Boolean((page.iconName && pageIcons[page.iconName]) || page.icon);
}

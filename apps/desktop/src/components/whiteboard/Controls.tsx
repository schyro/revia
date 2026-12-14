import type { ReactNode } from "react";
import {
  ArrowUpToLine,
  ArrowDownToLine,
  Circle,
  Copy,
  Diamond,
  Download,
  Eraser,
  Frame,
  Hand,
  ImagePlus,
  Maximize,
  Minus,
  MousePointer2,
  MoveRight,
  Pencil,
  Plus,
  Redo2,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  Slash,
} from "lucide-react";
import { isConnector, whiteboardColors, type WhiteboardElement } from "@revia/core";
import { useTranslation, type MessageKey } from "../../lib/i18n";
import { HUES, STICKY_PAPER } from "./render";

export type Tool = "select" | "hand" | "sticky" | "text" | "rect" | "ellipse" | "diamond" | "arrow" | "line" | "draw" | "eraser" | "frame" | "image";

/** Style for new elements; also what the panel shows when nothing is selected. */
export type BoardStyle = {
  color: string;
  stickyColor: string;
  fill: string;
  strokeWidth: number;
  strokeStyle: "solid" | "dashed";
  fontSize: number;
};

const TOOLS: {
  tool: Tool;
  Icon: typeof Square;
  label: MessageKey;
  key: string;
}[] = [
  {
    tool: "select",
    Icon: MousePointer2,
    label: "whiteboard.tool.select",
    key: "V",
  },
  { tool: "hand", Icon: Hand, label: "whiteboard.tool.hand", key: "H" },
  {
    tool: "sticky",
    Icon: StickyNote,
    label: "whiteboard.tool.sticky",
    key: "S",
  },
  { tool: "text", Icon: Type, label: "whiteboard.tool.text", key: "T" },
  { tool: "rect", Icon: Square, label: "whiteboard.tool.rect", key: "R" },
  { tool: "ellipse", Icon: Circle, label: "whiteboard.tool.ellipse", key: "O" },
  {
    tool: "diamond",
    Icon: Diamond,
    label: "whiteboard.tool.diamond",
    key: "D",
  },
  { tool: "arrow", Icon: MoveRight, label: "whiteboard.tool.arrow", key: "A" },
  { tool: "line", Icon: Slash, label: "whiteboard.tool.line", key: "L" },
  { tool: "draw", Icon: Pencil, label: "whiteboard.tool.draw", key: "P" },
  { tool: "eraser", Icon: Eraser, label: "whiteboard.tool.eraser", key: "E" },
  { tool: "frame", Icon: Frame, label: "whiteboard.tool.frame", key: "F" },
  { tool: "image", Icon: ImagePlus, label: "whiteboard.tool.image", key: "I" },
];

const iconButton = "grid size-8 place-items-center rounded-control text-muted hover:bg-hover hover:text-fg disabled:opacity-40";

export function Toolbar({ tool, onTool }: { tool: Tool; onTool: (tool: Tool) => void }) {
  const t = useTranslation();
  return (
    <div
      data-board-ui
      role="toolbar"
      aria-label={t("whiteboard.tools")}
      className="flex items-center gap-0.5 rounded-card border border-line bg-panel p-1 shadow-card"
    >
      {TOOLS.map(({ tool: item, Icon, label, key }, index) => (
        <span key={item} className="flex items-center">
          {(index === 2 || index === 10) && <span className="mx-1 h-5 w-px bg-line" />}
          <button
            type="button"
            title={`${t(label)} (${key})`}
            aria-label={t(label)}
            aria-pressed={tool === item}
            onClick={() => onTool(item)}
            className={`${iconButton} ${tool === item ? "bg-accent/15 text-accent hover:bg-accent/20 hover:text-accent" : ""}`}
          >
            <Icon className="size-4" />
          </button>
        </span>
      ))}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium text-faint">{title}</span>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  );
}

function Swatch({ color, label, active, onClick, ring }: { color: string; label: string; active: boolean; onClick: () => void; ring?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`grid size-6 place-items-center rounded-md border ${active ? "border-accent ring-1 ring-accent" : "border-line"}`}
    >
      <span className={`size-4 rounded ${ring ? "border-2" : ""}`} style={ring ? { borderColor: color } : { background: color }} />
    </button>
  );
}

function Choice({ active, onClick, label, children }: { active: boolean; onClick: () => void; label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`grid h-7 min-w-7 place-items-center rounded-md border px-1.5 text-[12px] ${active ? "border-accent bg-accent/10 text-accent" : "border-line text-muted hover:bg-hover hover:text-fg"}`}
    >
      {children}
    </button>
  );
}

const FONT_SIZES: { size: number; label: string }[] = [
  { size: 16, label: "S" },
  { size: 20, label: "M" },
  { size: 28, label: "L" },
  { size: 40, label: "XL" },
];

const STROKE_WIDTHS = [1, 2, 4];

const isShape = (type: string) => type === "rect" || type === "ellipse" || type === "diamond";

export function StylePanel({
  style,
  elements,
  tool,
  onStyle,
  onHeads,
  onReorder,
  onDuplicate,
  onDelete,
}: {
  style: BoardStyle;
  elements: WhiteboardElement[];
  tool: Tool;
  onStyle: (change: Partial<BoardStyle>) => void;
  onHeads: (which: "startHead" | "endHead", value: "none" | "arrow") => void;
  onReorder: (to: "front" | "back") => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const t = useTranslation();
  const types = new Set<string>(elements.length > 0 ? elements.map((el) => el.type) : [tool]);
  const first = elements[0];
  // Show the selection's own values when it has some; otherwise the style for new elements.
  const value = <K extends keyof WhiteboardElement>(key: K, fallback: WhiteboardElement[K], match: (el: WhiteboardElement) => boolean) => {
    const el = elements.find(match);
    return el ? el[key] : fallback;
  };
  const strokable = [...types].some((type) => type !== "sticky" && type !== "image" && type !== "frame");
  const lined = [...types].some((type) => isShape(type) || type === "arrow" || type === "line" || type === "draw");
  const texty = [...types].some((type) => type === "sticky" || type === "text" || isShape(type));
  const color = value("color", style.color, (el) => el.type !== "sticky" && el.type !== "image" && el.type !== "frame");
  const sticky = value("color", style.stickyColor, (el) => el.type === "sticky");
  const fill = value("fill", style.fill, (el) => isShape(el.type));
  const width = value("strokeWidth", style.strokeWidth, (el) => isShape(el.type) || isConnector(el) || el.type === "draw");
  const dashed = value("strokeStyle", style.strokeStyle, (el) => isShape(el.type) || isConnector(el) || el.type === "draw");
  const fontSize = value("fontSize", style.fontSize, (el) => el.type === "sticky" || el.type === "text" || isShape(el.type));
  const connector = elements.find(isConnector);
  const colorLabel = (name: string) => t(`whiteboard.color.${name}` as MessageKey);

  return (
    <div
      data-board-ui
      className="absolute top-16 left-3 flex w-52 flex-col gap-3 rounded-card border border-line bg-panel p-3 shadow-card"
      onPointerDown={(event) => event.stopPropagation()}
    >
      {types.has("sticky") && (
        <Section title={t("whiteboard.style.noteColor")}>
          {Object.entries(STICKY_PAPER).map(([name, paper]) => (
            <Swatch key={name} color={paper} label={colorLabel(name)} active={sticky === name} onClick={() => onStyle({ stickyColor: name })} />
          ))}
        </Section>
      )}
      {strokable && (
        <Section title={t("whiteboard.style.stroke")}>
          {whiteboardColors.map((name) => (
            <Swatch key={name} color={HUES[name] ?? "var(--text)"} label={colorLabel(name)} active={color === name} onClick={() => onStyle({ color: name })} />
          ))}
        </Section>
      )}
      {[...types].some(isShape) && (
        <Section title={t("whiteboard.style.fill")}>
          <Choice active={fill === "none"} onClick={() => onStyle({ fill: "none" })} label={t("whiteboard.style.noFill")}>
            <span className="size-4 rounded border border-dashed border-faint" />
          </Choice>
          {whiteboardColors.map((name) => (
            <Swatch
              key={name}
              color={HUES[name] ? `${HUES[name]}66` : "var(--line-strong)"}
              label={colorLabel(name)}
              active={fill === name}
              onClick={() => onStyle({ fill: name })}
            />
          ))}
        </Section>
      )}
      {lined && (
        <Section title={t("whiteboard.style.strokeWidth")}>
          {STROKE_WIDTHS.map((w) => (
            <Choice key={w} active={width === w} onClick={() => onStyle({ strokeWidth: w })} label={`${w}px`}>
              <span className="w-4 rounded-full bg-current" style={{ height: Math.max(1, w) }} />
            </Choice>
          ))}
          <span className="mx-0.5 w-px self-stretch bg-line" />
          <Choice active={dashed === "solid"} onClick={() => onStyle({ strokeStyle: "solid" })} label={t("whiteboard.style.solid")}>
            <span className="w-4 border-t-2 border-current" />
          </Choice>
          <Choice active={dashed === "dashed"} onClick={() => onStyle({ strokeStyle: "dashed" })} label={t("whiteboard.style.dashed")}>
            <span className="w-4 border-t-2 border-dashed border-current" />
          </Choice>
        </Section>
      )}
      {texty && (
        <Section title={t("whiteboard.style.fontSize")}>
          {FONT_SIZES.map(({ size, label }) => (
            <Choice key={size} active={fontSize === size} onClick={() => onStyle({ fontSize: size })} label={label}>
              {label}
            </Choice>
          ))}
        </Section>
      )}
      {connector && (
        <Section title={t("whiteboard.style.arrowheads")}>
          <Choice
            active={(connector.startHead ?? "none") === "arrow"}
            onClick={() => onHeads("startHead", (connector.startHead ?? "none") === "arrow" ? "none" : "arrow")}
            label={t("whiteboard.style.startHead")}
          >
            <MoveRight className="size-3.5 rotate-180" />
          </Choice>
          <Choice
            active={(connector.endHead ?? (connector.type === "arrow" ? "arrow" : "none")) === "arrow"}
            onClick={() => onHeads("endHead", (connector.endHead ?? (connector.type === "arrow" ? "arrow" : "none")) === "arrow" ? "none" : "arrow")}
            label={t("whiteboard.style.endHead")}
          >
            <MoveRight className="size-3.5" />
          </Choice>
        </Section>
      )}
      {first && (
        <Section title={t("whiteboard.style.actions")}>
          <button
            type="button"
            className={iconButton}
            title={t("whiteboard.bringToFront")}
            aria-label={t("whiteboard.bringToFront")}
            onClick={() => onReorder("front")}
          >
            <ArrowUpToLine className="size-4" />
          </button>
          <button
            type="button"
            className={iconButton}
            title={t("whiteboard.sendToBack")}
            aria-label={t("whiteboard.sendToBack")}
            onClick={() => onReorder("back")}
          >
            <ArrowDownToLine className="size-4" />
          </button>
          <button type="button" className={iconButton} title={t("common.duplicate")} aria-label={t("common.duplicate")} onClick={onDuplicate}>
            <Copy className="size-4" />
          </button>
          <button
            type="button"
            className={`${iconButton} hover:text-danger`}
            title={t("whiteboard.delete")}
            aria-label={t("whiteboard.delete")}
            onClick={onDelete}
          >
            <Trash2 className="size-4" />
          </button>
        </Section>
      )}
    </div>
  );
}

export function ZoomControls({
  zoom,
  onZoom,
  onReset,
  onFit,
  onUndo,
  onRedo,
}: {
  zoom: number;
  onZoom: (factor: number) => void;
  onReset: () => void;
  onFit: () => void;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const t = useTranslation();
  const panel = "flex items-center gap-0.5 rounded-card border border-line bg-panel p-1 shadow-card";
  return (
    <>
      <div data-board-ui className={`absolute bottom-3 left-3 ${panel}`}>
        <button type="button" className={iconButton} title={t("whiteboard.zoomOut")} aria-label={t("whiteboard.zoomOut")} onClick={() => onZoom(1 / 1.2)}>
          <Minus className="size-4" />
        </button>
        <button
          type="button"
          className="h-8 min-w-14 rounded-control px-1 text-[12px] text-muted tabular-nums hover:bg-hover hover:text-fg"
          title={t("whiteboard.resetZoom")}
          onClick={onReset}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" className={iconButton} title={t("whiteboard.zoomIn")} aria-label={t("whiteboard.zoomIn")} onClick={() => onZoom(1.2)}>
          <Plus className="size-4" />
        </button>
        <button type="button" className={iconButton} title={`${t("whiteboard.zoomToFit")} (Shift+1)`} aria-label={t("whiteboard.zoomToFit")} onClick={onFit}>
          <Maximize className="size-4" />
        </button>
        <span className="mx-1 h-5 w-px bg-line" />
        <button type="button" className={iconButton} title={t("whiteboard.undo")} aria-label={t("whiteboard.undo")} onClick={onUndo}>
          <Undo2 className="size-4" />
        </button>
        <button type="button" className={iconButton} title={t("whiteboard.redo")} aria-label={t("whiteboard.redo")} onClick={onRedo}>
          <Redo2 className="size-4" />
        </button>
      </div>
    </>
  );
}

export function ExportButton({ onExport }: { onExport: () => void }) {
  const t = useTranslation();
  return (
    <div data-board-ui className="flex items-center rounded-card border border-line bg-panel p-1 shadow-card">
      <button
        type="button"
        className="flex h-8 items-center gap-1.5 rounded-control px-2 text-[13px] whitespace-nowrap text-muted hover:bg-hover hover:text-fg"
        onClick={onExport}
        title={t("whiteboard.exportHint")}
        aria-label={t("whiteboard.exportPng")}
      >
        <Download className="size-4" /> <span className="max-[1100px]:hidden">{t("whiteboard.exportPng")}</span>
      </button>
    </div>
  );
}

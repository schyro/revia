import { useState, type ReactNode, type Ref } from "react";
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
  Bold,
  Italic,
  Underline,
  Strikethrough,
  TextAlignStart,
  TextAlignCenter,
  TextAlignEnd,
  List,
  ListChecks,
  ListOrdered,
  Link2,
  Lock,
  LockOpen,
  Highlighter,
  Baseline,
  EllipsisVertical,
  ChevronUp,
  ChevronDown,
  Shapes,
  ExternalLink,
} from "lucide-react";
import { isConnector, whiteboardColors, type WhiteboardElement, type WhiteboardFont } from "@revia/core";
import { actionHint, formatShortcut } from "../../lib/actions";
import { useTranslation, type MessageKey } from "../../lib/i18n";
import { MenuItem, Popover } from "../ui/Popover";
import { FONT_STACKS, HUES, STICKY_PAPER, stickyPaper } from "./render";
import { listKind, type ListKind } from "./lists";

export type Tool = "select" | "hand" | "sticky" | "text" | "rect" | "ellipse" | "diamond" | "arrow" | "line" | "draw" | "eraser" | "frame" | "image";

/** Style for new elements; also what the panel shows when nothing is selected. */
export type BoardStyle = {
  color: string;
  stickyColor: string;
  fill: string;
  strokeWidth: number;
  strokeStyle: "solid" | "dashed";
  fontSize: number;
  fontFamily: WhiteboardFont;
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
            data-tooltip={t(label)}
            data-tooltip-keys={key}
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

function Swatch({ color, label, active, onClick, ring }: { color: string; label: string; active: boolean; onClick: () => void; ring?: boolean }) {
  return (
    <button
      type="button"
      data-tooltip={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`grid size-7 place-items-center rounded-md border ${active ? "border-accent ring-1 ring-accent" : "border-transparent hover:border-line"}`}
    >
      <span className={`size-5 rounded ${ring ? "border-2" : ""}`} style={ring ? { borderColor: color } : { background: color }} />
    </button>
  );
}

function Choice({ active, onClick, label, children }: { active: boolean; onClick: () => void; label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      data-tooltip={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`grid h-7 min-w-7 place-items-center rounded-md border px-1.5 text-[12px] ${active ? "border-accent bg-accent/10 text-accent" : "border-line text-muted hover:bg-hover hover:text-fg"}`}
    >
      {children}
    </button>
  );
}

function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium text-faint">{title}</span>
      <div className="flex max-w-60 flex-wrap gap-1">{children}</div>
    </div>
  );
}

/** Font sizes the up and down arrows step through. */
const FONT_STEPS = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48, 56, 64, 72, 96, 128];
const STROKE_WIDTHS = [1, 2, 4, 8];
const FONTS: { family: WhiteboardFont; label: MessageKey }[] = [
  { family: "sans", label: "whiteboard.font.sans" },
  { family: "serif", label: "whiteboard.font.serif" },
  { family: "mono", label: "whiteboard.font.mono" },
  { family: "hand", label: "whiteboard.font.hand" },
];

const isShape = (type: string) => type === "rect" || type === "ellipse" || type === "diamond";
export const hasStyledText = (type: string) => type === "sticky" || type === "text" || isShape(type);

/** A style change for the selection; each element takes the parts that apply to it. */
export type StyleChange = Partial<{
  stickyColor: string;
  color: string;
  fill: string;
  strokeWidth: number;
  strokeStyle: "solid" | "dashed";
  fontSize: number;
  fontFamily: WhiteboardFont;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  align: "left" | "center" | "right";
  textColor: string;
  highlight: string;
  list: ListKind | null;
  startHead: "none" | "arrow";
  endHead: "none" | "arrow";
  link: string;
  locked: boolean;
}>;

const LISTS: { kind: ListKind; label: MessageKey; Icon: typeof List }[] = [
  { kind: "bullet", label: "whiteboard.style.list.bullet", Icon: List },
  { kind: "number", label: "whiteboard.style.list.number", Icon: ListOrdered },
  { kind: "check", label: "whiteboard.style.list.check", Icon: ListChecks },
];

/** Only web and mail links open from a board. Returns the normalized link, or null. */
export function normalizeLink(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:" ? url.href : null;
  } catch {
    return null;
  }
}

const bar = "flex items-center gap-0.5 rounded-card border border-line bg-panel p-1 shadow-card";
const divider = <span className="mx-0.5 h-5 w-px shrink-0 bg-line" />;
// Buttons keep focus where it is, so formatting works while a text is being edited.
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

function BarButton({
  label,
  active,
  onClick,
  children,
  danger,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      data-tooltip={label}
      aria-label={label}
      aria-pressed={active}
      onMouseDown={keepFocus}
      onClick={onClick}
      className={`${iconButton} ${active ? "bg-accent/15 text-accent hover:bg-accent/20 hover:text-accent" : ""} ${danger ? "hover:text-danger" : ""}`}
    >
      {children}
    </button>
  );
}

/** A toolbar button that opens a panel below it. */
function BarPopover({ label, icon, children, wide }: { label: string; icon: ReactNode; children: (close: () => void) => ReactNode; wide?: boolean }) {
  return (
    <Popover
      placement="bottom"
      className={wide ? "p-2" : "p-1"}
      trigger={(props, open) => (
        <button {...props} type="button" data-tooltip={label} aria-label={label} className={`${iconButton} ${open ? "bg-hover text-fg" : ""}`}>
          {icon}
        </button>
      )}
    >
      {children}
    </Popover>
  );
}

function ColorDot({ color, ring }: { color: string; ring?: boolean }) {
  return <span className={`size-4 rounded-full ${ring ? "border-2" : "border border-line"}`} style={ring ? { borderColor: color } : { background: color }} />;
}

/**
 * Formatting toolbar that floats above the selection. The board positions it through `barRef`
 * (it follows panning and zooming without re-rendering).
 */
export function ContextToolbar({
  elements,
  barRef,
  onChange,
  onReorder,
  onDuplicate,
  onDelete,
  onOpenLink,
}: {
  elements: WhiteboardElement[];
  barRef: Ref<HTMLDivElement>;
  onChange: (change: StyleChange) => void;
  onReorder: (to: "front" | "back") => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onOpenLink: (url: string) => void;
}) {
  const t = useTranslation();
  const colorLabel = (name: string) => t(`whiteboard.color.${name}` as MessageKey);
  const first = elements[0];
  if (!first) return null;
  const locked = elements.every((el) => el.locked);
  const find = (match: (el: WhiteboardElement) => boolean) => elements.find(match);

  const sticky = find((el) => el.type === "sticky");
  const shape = find((el) => isShape(el.type));
  const stroked = find((el) => isShape(el.type) || isConnector(el) || el.type === "draw");
  const colored = find((el) => el.type !== "sticky" && el.type !== "image" && el.type !== "frame");
  const texted = find((el) => hasStyledText(el.type));
  const connector = find(isConnector);
  const single = elements.length === 1 ? first : null;

  const textColor = texted ? (texted.type === "text" ? texted.color : (texted.textColor ?? (texted.type === "sticky" ? "default" : texted.color))) : "default";
  const swatchColor = (name: string) => HUES[name] ?? "var(--text)";
  const size = texted?.fontSize ?? 20;
  const stepSize = (direction: 1 | -1) => {
    const next = direction === 1 ? FONT_STEPS.find((step) => step > size) : [...FONT_STEPS].reverse().find((step) => step < size);
    if (next) onChange({ fontSize: next });
  };
  const align = texted ? (texted.align ?? (isShape(texted.type) ? "center" : "left")) : "left";
  const AlignIcon = align === "center" ? TextAlignCenter : align === "right" ? TextAlignEnd : TextAlignStart;
  const currentList = texted ? listKind(texted.text) : null;
  const ListIcon = LISTS.find((item) => item.kind === currentList)?.Icon ?? List;
  const endHead = connector ? (connector.endHead ?? (connector.type === "arrow" ? "arrow" : "none")) : "none";
  const startHead = connector?.startHead ?? "none";

  return (
    <div
      ref={barRef}
      data-board-ui
      role="toolbar"
      aria-label={t("whiteboard.formatting")}
      className={`absolute top-0 left-0 z-20 ${bar}`}
      style={{ visibility: "hidden" }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {locked ? (
        <BarButton label={t("whiteboard.unlock")} active onClick={() => onChange({ locked: false })}>
          <Lock className="size-4" />
        </BarButton>
      ) : (
        <>
          {sticky && (
            <BarPopover label={t("whiteboard.style.noteColor")} icon={<ColorDot color={stickyPaper(sticky.color)} />} wide>
              {() => (
                <div className="flex max-w-60 flex-wrap gap-1">
                  {Object.entries(STICKY_PAPER).map(([name, paper]) => (
                    <Swatch key={name} color={paper} label={colorLabel(name)} active={sticky.color === name} onClick={() => onChange({ stickyColor: name })} />
                  ))}
                </div>
              )}
            </BarPopover>
          )}
          {stroked && (
            <BarPopover
              label={shape ? t("whiteboard.style.shape") : t("whiteboard.style.line")}
              icon={shape ? <Shapes className="size-4" /> : <ColorDot color={swatchColor(stroked.color)} ring />}
              wide
            >
              {() => (
                <div className="flex flex-col gap-3">
                  <PanelSection title={t("whiteboard.style.stroke")}>
                    {whiteboardColors.map((name) => (
                      <Swatch key={name} color={swatchColor(name)} label={colorLabel(name)} active={stroked.color === name} onClick={() => onChange({ color: name })} />
                    ))}
                  </PanelSection>
                  {shape && (
                    <PanelSection title={t("whiteboard.style.fill")}>
                      <Choice active={shape.fill === "none"} onClick={() => onChange({ fill: "none" })} label={t("whiteboard.style.noFill")}>
                        <span className="size-4 rounded border border-dashed border-faint" />
                      </Choice>
                      {whiteboardColors.map((name) => (
                        <Swatch
                          key={name}
                          color={HUES[name] ? `${HUES[name]}66` : "var(--line-strong)"}
                          label={colorLabel(name)}
                          active={shape.fill === name}
                          onClick={() => onChange({ fill: name })}
                        />
                      ))}
                    </PanelSection>
                  )}
                  <PanelSection title={t("whiteboard.style.strokeWidth")}>
                    {STROKE_WIDTHS.map((w) => (
                      <Choice key={w} active={stroked.strokeWidth === w} onClick={() => onChange({ strokeWidth: w })} label={`${w}px`}>
                        <span className="w-4 rounded-full bg-current" style={{ height: Math.max(1, Math.min(w, 6)) }} />
                      </Choice>
                    ))}
                    <span className="mx-0.5 w-px self-stretch bg-line" />
                    <Choice active={stroked.strokeStyle === "solid"} onClick={() => onChange({ strokeStyle: "solid" })} label={t("whiteboard.style.solid")}>
                      <span className="w-4 border-t-2 border-current" />
                    </Choice>
                    <Choice active={stroked.strokeStyle === "dashed"} onClick={() => onChange({ strokeStyle: "dashed" })} label={t("whiteboard.style.dashed")}>
                      <span className="w-4 border-t-2 border-dashed border-current" />
                    </Choice>
                  </PanelSection>
                </div>
              )}
            </BarPopover>
          )}
          {!stroked && colored && !texted && (
            <BarPopover label={t("whiteboard.style.stroke")} icon={<ColorDot color={swatchColor(colored.color)} />} wide>
              {() => (
                <div className="flex max-w-60 flex-wrap gap-1">
                  {whiteboardColors.map((name) => (
                    <Swatch key={name} color={swatchColor(name)} label={colorLabel(name)} active={colored.color === name} onClick={() => onChange({ color: name })} />
                  ))}
                </div>
              )}
            </BarPopover>
          )}
          {connector && (
            <>
              <BarButton
                label={t("whiteboard.style.startHead")}
                active={startHead === "arrow"}
                onClick={() => onChange({ startHead: startHead === "arrow" ? "none" : "arrow" })}
              >
                <MoveRight className="size-4 rotate-180" />
              </BarButton>
              <BarButton label={t("whiteboard.style.endHead")} active={endHead === "arrow"} onClick={() => onChange({ endHead: endHead === "arrow" ? "none" : "arrow" })}>
                <MoveRight className="size-4" />
              </BarButton>
            </>
          )}
          {texted && (
            <>
              {(sticky || stroked || connector) && divider}
              <Popover
                placement="bottom-start"
                trigger={(props, open) => (
                  <button
                    {...props}
                    type="button"
                    data-tooltip={t("whiteboard.style.font")}
                    className={`flex h-8 min-w-24 items-center rounded-control px-2 text-left text-[13px] text-fg hover:bg-hover ${open ? "bg-hover" : ""}`}
                    style={{ fontFamily: fontFamilyCss(texted.fontFamily) }}
                  >
                    {t(FONTS.find((font) => font.family === texted.fontFamily)?.label ?? "whiteboard.font.sans")}
                  </button>
                )}
              >
                {(close) =>
                  FONTS.map((font) => (
                    <MenuItem
                      key={font.family}
                      active={texted.fontFamily === font.family}
                      onClick={() => {
                        onChange({ fontFamily: font.family });
                        close();
                      }}
                    >
                      <span style={{ fontFamily: fontFamilyCss(font.family) }}>{t(font.label)}</span>
                    </MenuItem>
                  ))
                }
              </Popover>
              <FontSizeInput size={size} onSize={(fontSize) => onChange({ fontSize })} onStep={stepSize} label={t("whiteboard.style.fontSize")} />
              {divider}
              <BarButton label={t("whiteboard.style.bold")} active={texted.bold} onClick={() => onChange({ bold: !texted.bold })}>
                <Bold className="size-4" />
              </BarButton>
              <BarButton label={t("whiteboard.style.italic")} active={texted.italic} onClick={() => onChange({ italic: !texted.italic })}>
                <Italic className="size-4" />
              </BarButton>
              <BarButton label={t("whiteboard.style.underline")} active={texted.underline} onClick={() => onChange({ underline: !texted.underline })}>
                <Underline className="size-4" />
              </BarButton>
              <BarButton label={t("whiteboard.style.strike")} active={texted.strike} onClick={() => onChange({ strike: !texted.strike })}>
                <Strikethrough className="size-4" />
              </BarButton>
              {divider}
              <BarButton
                label={t("whiteboard.style.align")}
                onClick={() => onChange({ align: align === "left" ? "center" : align === "center" ? "right" : "left" })}
              >
                <AlignIcon className="size-4" />
              </BarButton>
              <Popover
                placement="bottom"
                initialFocus={-1}
                returnFocus={false}
                trigger={(props, open) => (
                  <button
                    {...props}
                    onMouseDown={keepFocus}
                    type="button"
                    data-tooltip={t("whiteboard.style.list")}
                    aria-label={t("whiteboard.style.list")}
                    aria-pressed={currentList !== null}
                    className={`${iconButton} ${currentList ? "bg-accent/15 text-accent hover:bg-accent/20 hover:text-accent" : open ? "bg-hover text-fg" : ""}`}
                  >
                    <ListIcon className="size-4" />
                  </button>
                )}
              >
                {(close) => (
                  // Keeps the focus in the text that is being edited.
                  <div onMouseDown={keepFocus}>
                    {LISTS.map(({ kind, label, Icon }) => (
                      <MenuItem
                        key={kind}
                        active={currentList === kind}
                        onClick={() => {
                          onChange({ list: currentList === kind ? null : kind });
                          close();
                        }}
                      >
                        <Icon className="size-4 text-muted" /> {t(label)}
                      </MenuItem>
                    ))}
                  </div>
                )}
              </Popover>
              {divider}
              <BarPopover
                label={t("whiteboard.style.textColor")}
                icon={
                  <span className="relative grid place-items-center">
                    <Baseline className="size-4" />
                    <span
                      className="absolute -bottom-0.5 h-0.5 w-3.5 rounded-full"
                      style={{ background: texted.type === "sticky" && textColor === "default" ? "#1f2330" : swatchColor(textColor) }}
                    />
                  </span>
                }
                wide
              >
                {() => (
                  <div className="flex max-w-60 flex-wrap gap-1">
                    {whiteboardColors.map((name) => (
                      <Swatch
                        key={name}
                        color={texted.type === "sticky" && name === "default" ? "#1f2330" : swatchColor(name)}
                        label={colorLabel(name)}
                        active={textColor === name}
                        onClick={() => onChange({ textColor: name })}
                      />
                    ))}
                  </div>
                )}
              </BarPopover>
              <BarPopover
                label={t("whiteboard.style.highlight")}
                icon={
                  <span className="relative grid place-items-center">
                    <Highlighter className="size-4" />
                    {texted.highlight !== "none" && (
                      <span className="absolute -bottom-0.5 h-0.5 w-3.5 rounded-full" style={{ background: swatchColor(texted.highlight) }} />
                    )}
                  </span>
                }
                wide
              >
                {() => (
                  <div className="flex max-w-60 flex-wrap gap-1">
                    <Choice active={texted.highlight === "none"} onClick={() => onChange({ highlight: "none" })} label={t("whiteboard.style.noHighlight")}>
                      <span className="size-4 rounded border border-dashed border-faint" />
                    </Choice>
                    {whiteboardColors.map((name) => (
                      <Swatch
                        key={name}
                        color={HUES[name] ? `${HUES[name]}66` : "var(--line-strong)"}
                        label={colorLabel(name)}
                        active={texted.highlight === name}
                        onClick={() => onChange({ highlight: name })}
                      />
                    ))}
                  </div>
                )}
              </BarPopover>
            </>
          )}
          {divider}
          {single && <LinkButton link={single.link} onLink={(link) => onChange({ link })} onOpen={onOpenLink} />}
          <BarButton label={t("whiteboard.lock")} onClick={() => onChange({ locked: true })}>
            <LockOpen className="size-4" />
          </BarButton>
        </>
      )}
      <Popover
        placement="bottom-end"
        trigger={(props, open) => (
          <button {...props} type="button" data-tooltip={t("whiteboard.more")} aria-label={t("whiteboard.more")} className={`${iconButton} ${open ? "bg-hover text-fg" : ""}`}>
            <EllipsisVertical className="size-4" />
          </button>
        )}
      >
        {(close) => (
          <>
            <MenuItem
              onClick={() => {
                onReorder("front");
                close();
              }}
            >
              <ArrowUpToLine className="size-4 text-muted" /> {t("whiteboard.bringToFront")}
            </MenuItem>
            <MenuItem
              onClick={() => {
                onReorder("back");
                close();
              }}
            >
              <ArrowDownToLine className="size-4 text-muted" /> {t("whiteboard.sendToBack")}
            </MenuItem>
            <MenuItem
              onClick={() => {
                onDuplicate();
                close();
              }}
            >
              <Copy className="size-4 text-muted" /> {t("common.duplicate")}
            </MenuItem>
            {!locked && (
              <MenuItem
                danger
                onClick={() => {
                  onDelete();
                  close();
                }}
              >
                <Trash2 className="size-4" /> {t("whiteboard.delete")}
              </MenuItem>
            )}
          </>
        )}
      </Popover>
    </div>
  );
}

function fontFamilyCss(family: string): string | undefined {
  return FONT_STACKS[family];
}

function FontSizeInput({ size, onSize, onStep, label }: { size: number; onSize: (size: number) => void; onStep: (direction: 1 | -1) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const apply = () => {
    if (draft === null) return;
    const value = Math.round(Number(draft));
    setDraft(null);
    if (Number.isFinite(value) && value >= 4 && value <= 400 && value !== size) onSize(value);
  };
  return (
    <div className="flex items-center" data-tooltip={label}>
      <input
        aria-label={label}
        inputMode="numeric"
        value={draft ?? String(Math.round(size))}
        onChange={(event) => setDraft(event.target.value.replace(/[^0-9]/g, ""))}
        onBlur={apply}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            apply();
          } else if (event.key === "Escape") setDraft(null);
          else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            onStep(event.key === "ArrowUp" ? 1 : -1);
          }
        }}
        className="h-8 w-10 rounded-control bg-transparent text-center text-[13px] text-fg tabular-nums outline-none hover:bg-hover focus:bg-hover"
      />
      <div className="flex flex-col">
        <button type="button" tabIndex={-1} aria-label={`${label} +`} onMouseDown={keepFocus} onClick={() => onStep(1)} className="grid h-4 w-5 place-items-center rounded text-muted hover:bg-hover hover:text-fg">
          <ChevronUp className="size-3.5" />
        </button>
        <button type="button" tabIndex={-1} aria-label={`${label} -`} onMouseDown={keepFocus} onClick={() => onStep(-1)} className="grid h-4 w-5 place-items-center rounded text-muted hover:bg-hover hover:text-fg">
          <ChevronDown className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

function LinkButton({ link, onLink, onOpen }: { link: string; onLink: (link: string) => void; onOpen: (url: string) => void }) {
  const t = useTranslation();
  const [value, setValue] = useState(link);
  const [invalid, setInvalid] = useState(false);
  return (
    <Popover
      placement="bottom"
      className="p-2"
      initialFocus={0}
      trigger={(props, open) => (
        <button
          {...props}
          type="button"
          data-tooltip={link ? t("whiteboard.link.edit") : t("whiteboard.link.add")}
          aria-label={link ? t("whiteboard.link.edit") : t("whiteboard.link.add")}
          onClick={(event) => {
            setValue(link);
            setInvalid(false);
            (props.onClick as ((event: React.MouseEvent) => void) | undefined)?.(event);
          }}
          className={`${iconButton} ${link ? "text-accent hover:text-accent" : ""} ${open ? "bg-hover" : ""}`}
        >
          <Link2 className="size-4" />
        </button>
      )}
    >
      {(close) => {
        const save = () => {
          if (value.trim() === "") {
            onLink("");
            close();
            return;
          }
          const normalized = normalizeLink(value);
          if (!normalized) {
            setInvalid(true);
            return;
          }
          onLink(normalized);
          close();
        };
        return (
          <form
            className="flex w-72 flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <input
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setInvalid(false);
              }}
              placeholder={t("whiteboard.link.placeholder")}
              className="h-8 rounded-control border border-line bg-bg px-2 text-[13px] text-fg outline-none focus:border-accent"
            />
            {invalid && <p className="text-[12px] text-danger">{t("whiteboard.link.invalid")}</p>}
            <div className="flex items-center gap-1">
              {link && (
                <>
                  <button
                    type="button"
                    className="flex h-7 items-center gap-1 rounded-control px-2 text-[12px] text-muted hover:bg-hover hover:text-fg"
                    onClick={() => {
                      onOpen(link);
                      close();
                    }}
                  >
                    <ExternalLink className="size-3.5" /> {t("whiteboard.link.open")}
                  </button>
                  <button
                    type="button"
                    className="h-7 rounded-control px-2 text-[12px] text-muted hover:bg-hover hover:text-danger"
                    onClick={() => {
                      onLink("");
                      close();
                    }}
                  >
                    {t("whiteboard.link.remove")}
                  </button>
                </>
              )}
              <button type="submit" className="ml-auto h-7 rounded-control bg-accent px-3 text-[12px] font-medium text-white hover:opacity-90">
                {t("whiteboard.link.save")}
              </button>
            </div>
          </form>
        );
      }}
    </Popover>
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
        <button type="button" className={iconButton} data-tooltip={t("whiteboard.zoomOut")} aria-label={t("whiteboard.zoomOut")} onClick={() => onZoom(1 / 1.2)}>
          <Minus className="size-4" />
        </button>
        <button
          type="button"
          className="h-8 min-w-14 rounded-control px-1 text-[12px] text-muted tabular-nums hover:bg-hover hover:text-fg"
          data-tooltip={t("whiteboard.resetZoom")}
          onClick={onReset}
        >
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" className={iconButton} data-tooltip={t("whiteboard.zoomIn")} aria-label={t("whiteboard.zoomIn")} onClick={() => onZoom(1.2)}>
          <Plus className="size-4" />
        </button>
        <button type="button" className={iconButton} data-tooltip={t("whiteboard.zoomToFit")} data-tooltip-keys={formatShortcut("Shift-1")} aria-label={t("whiteboard.zoomToFit")} onClick={onFit}>
          <Maximize className="size-4" />
        </button>
        <span className="mx-1 h-5 w-px bg-line" />
        <button type="button" className={iconButton} data-tooltip={t("whiteboard.undo")} data-tooltip-keys={actionHint("undo")} aria-label={t("whiteboard.undo")} onClick={onUndo}>
          <Undo2 className="size-4" />
        </button>
        <button type="button" className={iconButton} data-tooltip={t("whiteboard.redo")} data-tooltip-keys={actionHint("redo")} aria-label={t("whiteboard.redo")} onClick={onRedo}>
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
        data-tooltip={t("whiteboard.exportHint")}
        aria-label={t("whiteboard.exportPng")}
      >
        <Download className="size-4" /> <span className="max-[1100px]:hidden">{t("whiteboard.exportPng")}</span>
      </button>
    </div>
  );
}

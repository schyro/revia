import { connectorPath, elementBounds, FRAME_LABEL_HEIGHT, isConnector, normalizeBox, type Box, type Vec, type WhiteboardElement } from "@revia/core";

/** Theme values read from the app's CSS variables, so the board follows the active theme. */
export type BoardTheme = {
  bg: string;
  panel: string;
  text: string;
  muted: string;
  faint: string;
  line: string;
  accent: string;
  font: string;
};

export function readTheme(): BoardTheme {
  const style = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    bg: get("--bg", "#f5f6fa"),
    panel: get("--panel", "#ffffff"),
    text: get("--text", "#161a26"),
    muted: get("--muted", "#5f6678"),
    faint: get("--faint", "#9aa0ae"),
    line: get("--line-strong", "rgba(20,24,40,0.14)"),
    accent: get("--accent", "#5566ff"),
    font: get("--font-sans", "system-ui, sans-serif"),
  };
}

/** Stroke and text hues per color name; `default` is the theme's text color. */
export const HUES: Record<string, string> = {
  gray: "#8b93a3",
  red: "#ef4444",
  orange: "#f08a3c",
  yellow: "#dba514",
  green: "#22b07d",
  blue: "#3b82f6",
  purple: "#8b5cf6",
  pink: "#ec4899",
};

/** Sticky note paper per color name; notes keep light paper and dark ink in every theme. */
export const STICKY_PAPER: Record<string, string> = {
  yellow: "#fde68a",
  orange: "#fed7aa",
  pink: "#fbcfe8",
  purple: "#ddd6fe",
  blue: "#bfdbfe",
  green: "#bbf7d0",
  gray: "#e5e7eb",
  red: "#fecaca",
};
const STICKY_INK = "#1f2330";

export function strokeColor(name: string, theme: BoardTheme): string {
  return HUES[name] ?? theme.text;
}

/** Shape fills are translucent tints, readable in light and dark themes. */
export function fillColor(name: string, theme: BoardTheme): string | null {
  if (name === "none") return null;
  const hue = HUES[name];
  return hue ? `${hue}40` : withAlpha(theme.text, 0.12);
}

export function stickyPaper(name: string): string {
  return STICKY_PAPER[name] ?? STICKY_PAPER.yellow!;
}

function withAlpha(color: string, alpha: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (!hex) return color;
  const n = parseInt(hex[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export const LINE_HEIGHT = 1.3;
/** Inner padding of sticky notes and shape labels. */
export const STICKY_PADDING = 14;
export const SHAPE_PADDING = 10;

export function fontFor(size: number, theme: BoardTheme, weight = 400): string {
  return `${weight} ${size}px ${theme.font}`;
}

/** Installed fonts per family name; the sans family is the app's own font. */
export const FONT_STACKS: Readonly<Record<string, string>> = {
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"Cascadia Code", Consolas, ui-monospace, monospace',
  hand: '"Segoe Print", "Comic Sans MS", "Bradley Hand", cursive',
};

export function familyStack(family: string, theme: BoardTheme): string {
  return FONT_STACKS[family] ?? theme.font;
}

export type TextStyle = Pick<WhiteboardElement, "fontSize" | "fontFamily" | "bold" | "italic">;

/** CSS font of an element's text, `scale` times its size. */
export function textFont(el: TextStyle, theme: BoardTheme, scale = 1): string {
  return `${el.italic ? "italic " : ""}${el.bold ? 700 : 400} ${el.fontSize * scale}px ${familyStack(el.fontFamily, theme)}`;
}

export function textAlignOf(el: Pick<WhiteboardElement, "type" | "align">): "left" | "center" | "right" {
  return el.align ?? (el.type === "rect" || el.type === "ellipse" || el.type === "diamond" ? "center" : "left");
}

/** Text color: a note's ink, a shape label's color (its stroke unless set), or a text's color. */
export function textColorOf(el: Pick<WhiteboardElement, "type" | "color" | "textColor">, theme: BoardTheme): string {
  if (el.type === "sticky") return el.textColor ? (HUES[el.textColor] ?? STICKY_INK) : STICKY_INK;
  if (el.type === "text") return strokeColor(el.color, theme);
  return strokeColor(el.textColor ?? el.color, theme);
}

export type TextLayout = { x: number; y: number; w: number; h: number; lines: string[]; font: string; align: "left" | "center" | "right" };

/** Where and how an element's text is laid out, in board units; the editor overlay uses it too. */
export function layoutText(el: WhiteboardElement, theme: BoardTheme, text = el.text): TextLayout {
  const b = normalizeBox(el);
  const font = textFont(el, theme);
  const align = textAlignOf(el);
  const step = el.fontSize * LINE_HEIGHT;
  if (el.type === "text") {
    const lines = text.split("\n");
    const size = measureText({ ...el, text }, theme);
    return { x: b.x, y: b.y, w: Math.max(b.w, size.w), h: lines.length * step, lines, font, align };
  }
  if (el.type === "sticky") {
    const w = Math.max(b.w - STICKY_PADDING * 2, el.fontSize);
    const lines = wrapText(text, font, w);
    return { x: b.x + STICKY_PADDING, y: b.y + STICKY_PADDING, w, h: lines.length * step, lines, font, align };
  }
  // Ellipses and diamonds have less room near their edges.
  const inset = el.type === "rect" ? SHAPE_PADDING : Math.max(SHAPE_PADDING, b.w * 0.15);
  const w = Math.max(b.w - inset * 2, el.fontSize);
  const lines = wrapText(text, font, w);
  const h = lines.length * step;
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h, lines, font, align };
}

/**
 * The index of the text line whose checklist box (☐ or ☑) is at board point (x, y), or null.
 * Only the first laid-out line of a paragraph carries a box; wrapped lines do not.
 */
export function checkboxAt(el: WhiteboardElement, theme: BoardTheme, x: number, y: number): number | null {
  if (!el.text.includes("☐") && !el.text.includes("☑")) return null;
  const layout = layoutText(el, theme);
  const step = el.fontSize * LINE_HEIGHT;
  const row = Math.floor((y - layout.y) / step);
  if (row < 0 || row >= layout.lines.length) return null;
  // Map the laid-out row back to its paragraph: a paragraph takes as many rows as it wraps into.
  const paragraphs = el.text.split("\n");
  let rowOfParagraph = 0;
  for (let index = 0; index < paragraphs.length; index++) {
    const paragraph = paragraphs[index]!;
    const rows = el.type === "text" ? 1 : wrapText(paragraph, layout.font, layout.w).length;
    if (row >= rowOfParagraph + rows) {
      rowOfParagraph += rows;
      continue;
    }
    if (row !== rowOfParagraph || !/^[☐☑] /.test(paragraph)) return null;
    const ctx = measurer();
    ctx.font = layout.font;
    const lineWidth = ctx.measureText(layout.lines[row] ?? "").width;
    const left = layout.align === "center" ? layout.x + (layout.w - lineWidth) / 2 : layout.align === "right" ? layout.x + layout.w - lineWidth : layout.x;
    const glyph = ctx.measureText(paragraph[0]!).width;
    return x >= left - 3 && x <= left + glyph + 3 ? index : null;
  }
  return null;
}

/** Draws laid-out text with alignment, highlight and decorations. */
function drawText(ctx: CanvasRenderingContext2D, el: WhiteboardElement, layout: TextLayout, theme: BoardTheme) {
  const step = el.fontSize * LINE_HEIGHT;
  const color = textColorOf(el, theme);
  const highlight = el.highlight && el.highlight !== "none" ? (HUES[el.highlight] ? `${HUES[el.highlight]}55` : withAlpha(theme.text, 0.15)) : null;
  ctx.font = layout.font;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  layout.lines.forEach((line, i) => {
    const width = ctx.measureText(line).width;
    const x = layout.align === "center" ? layout.x + (layout.w - width) / 2 : layout.align === "right" ? layout.x + layout.w - width : layout.x;
    const y = layout.y + step * i;
    if (highlight && line.trim()) {
      ctx.fillStyle = highlight;
      ctx.fillRect(x - 2, y + step * 0.08, width + 4, step * 0.84);
    }
    ctx.fillStyle = color;
    ctx.fillText(line, x, y + step / 2);
    if ((el.underline || el.strike) && width > 0) {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, el.fontSize / 16);
      ctx.setLineDash([]);
      ctx.beginPath();
      if (el.underline) {
        ctx.moveTo(x, y + step / 2 + el.fontSize * 0.42);
        ctx.lineTo(x + width, y + step / 2 + el.fontSize * 0.42);
      }
      if (el.strike) {
        ctx.moveTo(x, y + step / 2 + el.fontSize * 0.04);
        ctx.lineTo(x + width, y + step / 2 + el.fontSize * 0.04);
      }
      ctx.stroke();
    }
  });
}

let measureContext: CanvasRenderingContext2D | null = null;
function measurer(): CanvasRenderingContext2D {
  measureContext ??= document.createElement("canvas").getContext("2d")!;
  return measureContext;
}

/** Splits text into lines: on newlines, and on word (or, for long words, character) breaks past `maxWidth`. */
export function wrapText(text: string, font: string, maxWidth: number | null): string[] {
  const ctx = measurer();
  ctx.font = font;
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (maxWidth === null || ctx.measureText(paragraph).width <= maxWidth) {
      lines.push(paragraph);
      continue;
    }
    const fits = (text: string) => ctx.measureText(text).width <= maxWidth;
    let line = "";
    for (const token of paragraph.split(/(\s+)/).filter(Boolean)) {
      if (fits(line + token)) {
        line += token;
        continue;
      }
      if (/^\s+$/.test(token)) {
        lines.push(line);
        line = "";
        continue;
      }
      if (line !== "") lines.push(line.trimEnd());
      line = "";
      if (fits(token)) {
        line = token;
        continue;
      }
      // A word wider than the box breaks by character.
      for (const char of token) {
        if (line !== "" && !fits(line + char)) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Size of a free text element: its widest line and all its lines. */
export function measureText(el: TextStyle & { text: string }, theme: BoardTheme): { w: number; h: number } {
  const ctx = measurer();
  ctx.font = textFont(el, theme);
  const lines = el.text.split("\n");
  const w = Math.max(...lines.map((line) => ctx.measureText(line).width), el.fontSize * 0.5);
  return { w: Math.ceil(w) + 2, h: Math.ceil(lines.length * el.fontSize * LINE_HEIGHT) };
}

export type Images = ReadonlyMap<string, HTMLImageElement | null>;

export type DrawEnv = {
  byId: ReadonlyMap<string, WhiteboardElement>;
  theme: BoardTheme;
  images: Images;
  /** Element whose text the editor overlay shows instead. */
  editingId: string | null;
  /** Elements drawn faded (about to be erased). */
  faded: ReadonlySet<string>;
  /** Fallback frame name. */
  frameName: string;
};

function dash(ctx: CanvasRenderingContext2D, el: WhiteboardElement) {
  ctx.setLineDash(el.strokeStyle === "dashed" ? [el.strokeWidth * 4, el.strokeWidth * 3] : []);
}

function shapePath(ctx: CanvasRenderingContext2D, el: WhiteboardElement) {
  const b = normalizeBox(el);
  ctx.beginPath();
  if (el.type === "ellipse") {
    ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
  } else if (el.type === "diamond") {
    ctx.moveTo(b.x + b.w / 2, b.y);
    ctx.lineTo(b.x + b.w, b.y + b.h / 2);
    ctx.lineTo(b.x + b.w / 2, b.y + b.h);
    ctx.lineTo(b.x, b.y + b.h / 2);
    ctx.closePath();
  } else {
    ctx.roundRect(b.x, b.y, b.w, b.h, Math.min(8, b.w / 4, b.h / 4));
  }
}


/**
 * A filled arrowhead at `to`, pointing along the curve's last direction (`from` is the
 * nearest distinct control point). `span` caps it on very short connectors.
 */
function arrowHead(ctx: CanvasRenderingContext2D, from: Vec, to: Vec, width: number, span: number) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const length = Math.min(8 + width * 3, span * 0.6);
  const spread = 0.42;
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - length * Math.cos(angle - spread), to.y - length * Math.sin(angle - spread));
  ctx.lineTo(to.x - length * Math.cos(angle + spread), to.y - length * Math.sin(angle + spread));
  ctx.closePath();
  ctx.setLineDash([]);
  ctx.fillStyle = ctx.strokeStyle;
  ctx.fill();
  ctx.stroke();
}

/** The first of `points` that differs from `p`, or `p` itself. */
function awayFrom(p: Vec, points: Vec[]): Vec {
  return points.find((q) => Math.hypot(q.x - p.x, q.y - p.y) > 0.5) ?? p;
}

function smoothPath(ctx: CanvasRenderingContext2D, points: Vec[]) {
  ctx.beginPath();
  if (points.length === 0) return;
  ctx.moveTo(points[0]!.x, points[0]!.y);
  if (points.length < 3) {
    for (const p of points.slice(1)) ctx.lineTo(p.x, p.y);
    if (points.length === 1) ctx.lineTo(points[0]!.x + 0.01, points[0]!.y);
    return;
  }
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const next = points[i + 1]!;
    ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
  }
  const last = points[points.length - 1]!;
  ctx.lineTo(last.x, last.y);
}

export function drawElement(ctx: CanvasRenderingContext2D, el: WhiteboardElement, env: DrawEnv) {
  const { theme } = env;
  ctx.save();
  if (env.faded.has(el.id)) ctx.globalAlpha = 0.3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const b = normalizeBox(el);
  const showText = env.editingId !== el.id;

  switch (el.type) {
    case "sticky": {
      ctx.shadowColor = "rgba(0,0,0,0.16)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = stickyPaper(el.color);
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, 4);
      ctx.fill();
      ctx.shadowColor = "transparent";
      if (showText && el.text) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(b.x, b.y, b.w, b.h);
        ctx.clip();
        drawText(ctx, el, layoutText(el, theme), theme);
        ctx.restore();
      }
      break;
    }
    case "text": {
      if (!showText) break;
      drawText(ctx, el, layoutText(el, theme), theme);
      break;
    }
    case "rect":
    case "ellipse":
    case "diamond": {
      shapePath(ctx, el);
      const fill = fillColor(el.fill, theme);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = strokeColor(el.color, theme);
      ctx.lineWidth = el.strokeWidth;
      dash(ctx, el);
      ctx.stroke();
      if (showText && el.text) drawText(ctx, el, layoutText(el, theme), theme);
      break;
    }
    case "line":
    case "arrow": {
      const { start, c1, c2, end } = connectorPath(el, env.byId);
      const endHead = (el.endHead ?? (el.type === "arrow" ? "arrow" : "none")) === "arrow";
      const startHead = (el.startHead ?? "none") === "arrow";
      const span = Math.hypot(end.x - start.x, end.y - start.y);
      ctx.strokeStyle = strokeColor(el.color, theme);
      ctx.lineWidth = el.strokeWidth;
      dash(ctx, el);
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
      ctx.stroke();
      if (endHead) arrowHead(ctx, awayFrom(end, [c2, c1, start]), end, el.strokeWidth, span);
      if (startHead) arrowHead(ctx, awayFrom(start, [c1, c2, end]), start, el.strokeWidth, span);
      break;
    }
    case "draw": {
      ctx.strokeStyle = strokeColor(el.color, theme);
      ctx.lineWidth = el.strokeWidth;
      dash(ctx, el);
      smoothPath(
        ctx,
        el.points.map(([x, y]) => ({ x: el.x + x, y: el.y + y })),
      );
      ctx.stroke();
      break;
    }
    case "image": {
      const image = env.images.get(el.src);
      if (image && image.complete && image.naturalWidth > 0) {
        ctx.drawImage(image, b.x, b.y, b.w, b.h);
      } else {
        ctx.fillStyle = withAlpha(theme.text, 0.06);
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.strokeStyle = theme.line;
        ctx.lineWidth = 1;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      }
      break;
    }
    case "frame": {
      ctx.fillStyle = withAlpha(theme.text, 0.025);
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, 6);
      ctx.fill();
      ctx.strokeStyle = theme.line;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (showText) {
        ctx.font = fontFor(13, theme, 500);
        ctx.fillStyle = theme.muted;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.save();
        ctx.beginPath();
        ctx.rect(b.x, b.y - FRAME_LABEL_HEIGHT, Math.max(b.w, 40), FRAME_LABEL_HEIGHT);
        ctx.clip();
        ctx.fillText(el.text || env.frameName, b.x + 2, b.y - FRAME_LABEL_HEIGHT / 2);
        ctx.restore();
      }
      break;
    }
  }
  ctx.restore();
}

/** Draws elements with frames underneath everything else, each group in z-order. */
export function drawElements(ctx: CanvasRenderingContext2D, elements: WhiteboardElement[], env: DrawEnv) {
  for (const el of elements) if (el.type === "frame") drawElement(ctx, el, env);
  for (const el of elements) if (el.type !== "frame") drawElement(ctx, el, env);
}

/** Radius of the link badge, in screen pixels. */
export const LINK_BADGE_RADIUS = 9;

/** Center of an element's link badge: its top-right corner. */
export function linkBadgeCenter(el: WhiteboardElement, byId: ReadonlyMap<string, WhiteboardElement>): Vec {
  const b = elementBounds(el, byId);
  return { x: b.x + b.w, y: b.y };
}

/** Draws a link badge centered on `c`, in screen pixels. */
export function drawLinkBadge(ctx: CanvasRenderingContext2D, c: Vec, theme: BoardTheme) {
  ctx.save();
  ctx.fillStyle = theme.accent;
  ctx.beginPath();
  ctx.arc(c.x, c.y, LINK_BADGE_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  // A small "open" arrow.
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(c.x - 3.5, c.y + 3.5);
  ctx.lineTo(c.x + 3.5, c.y - 3.5);
  ctx.moveTo(c.x - 1, c.y - 3.5);
  ctx.lineTo(c.x + 3.5, c.y - 3.5);
  ctx.lineTo(c.x + 3.5, c.y + 1);
  ctx.stroke();
  ctx.restore();
}

export type Viewport = { x: number; y: number; zoom: number };

export function drawGrid(ctx: CanvasRenderingContext2D, view: Viewport, width: number, height: number, theme: BoardTheme) {
  let step = 24 * view.zoom;
  while (step < 12) step *= 2;
  const ox = ((view.x % step) + step) % step;
  const oy = ((view.y % step) + step) % step;
  ctx.fillStyle = theme.line;
  const r = Math.max(0.8, Math.min(1.4, view.zoom));
  for (let x = ox; x < width; x += step) {
    for (let y = oy; y < height; y += step) {
      ctx.fillRect(x - r / 2, y - r / 2, r, r);
    }
  }
}

/** Bounds of elements including frame labels and stroke widths, for export and zoom-to-fit. */
export function contentBounds(elements: WhiteboardElement[], byId: ReadonlyMap<string, WhiteboardElement>): Box | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    const b = elementBounds(el, byId);
    const pad = isConnector(el) || el.type === "draw" ? el.strokeWidth + (el.type === "arrow" ? 12 : 0) : el.strokeWidth / 2;
    const top = el.type === "frame" ? FRAME_LABEL_HEIGHT : 0;
    minX = Math.min(minX, b.x - pad);
    minY = Math.min(minY, b.y - pad - top);
    maxX = Math.max(maxX, b.x + b.w + pad);
    maxY = Math.max(maxY, b.y + b.h + pad);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

import { connectorEnds, elementBounds, FRAME_LABEL_HEIGHT, isConnector, normalizeBox, type Box, type Vec, type WhiteboardElement } from "@revia/core";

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
export function measureText(text: string, fontSize: number, theme: BoardTheme): { w: number; h: number } {
  const ctx = measurer();
  ctx.font = fontFor(fontSize, theme);
  const lines = text.split("\n");
  const w = Math.max(...lines.map((line) => ctx.measureText(line).width), fontSize * 0.5);
  return {
    w: Math.ceil(w) + 2,
    h: Math.ceil(lines.length * fontSize * LINE_HEIGHT),
  };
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

function drawLines(ctx: CanvasRenderingContext2D, lines: string[], x: number, y: number, fontSize: number, align: "left" | "center") {
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  const step = fontSize * LINE_HEIGHT;
  lines.forEach((line, i) => ctx.fillText(line, x, y + step * i + step / 2));
}

function arrowHead(ctx: CanvasRenderingContext2D, from: Vec, to: Vec, width: number) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const length = Math.min(10 + width * 3, Math.hypot(to.x - from.x, to.y - from.y) * 0.6);
  ctx.beginPath();
  for (const side of [-1, 1]) {
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(to.x - length * Math.cos(angle + side * 0.45), to.y - length * Math.sin(angle + side * 0.45));
  }
  ctx.setLineDash([]);
  ctx.stroke();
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
        const font = fontFor(el.fontSize, theme);
        ctx.font = font;
        ctx.fillStyle = STICKY_INK;
        drawLines(ctx, wrapText(el.text, font, b.w - STICKY_PADDING * 2), b.x + STICKY_PADDING, b.y + STICKY_PADDING, el.fontSize, "left");
        ctx.restore();
      }
      break;
    }
    case "text": {
      if (!showText) break;
      ctx.font = fontFor(el.fontSize, theme);
      ctx.fillStyle = strokeColor(el.color, theme);
      drawLines(ctx, el.text.split("\n"), b.x, b.y, el.fontSize, "left");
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
      if (showText && el.text) {
        const font = fontFor(el.fontSize, theme);
        ctx.font = font;
        ctx.fillStyle = strokeColor(el.color, theme);
        // Ellipses and diamonds have less room near their edges.
        const inset = el.type === "rect" ? SHAPE_PADDING : Math.max(SHAPE_PADDING, b.w * 0.15);
        const lines = wrapText(el.text, font, Math.max(b.w - inset * 2, el.fontSize));
        const height = lines.length * el.fontSize * LINE_HEIGHT;
        drawLines(ctx, lines, b.x + b.w / 2, b.y + (b.h - height) / 2, el.fontSize, "center");
      }
      break;
    }
    case "line":
    case "arrow": {
      const { start, end } = connectorEnds(el, env.byId);
      ctx.strokeStyle = strokeColor(el.color, theme);
      ctx.lineWidth = el.strokeWidth;
      dash(ctx, el);
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      const endHead = el.endHead ?? (el.type === "arrow" ? "arrow" : "none");
      const startHead = el.startHead ?? "none";
      if (endHead === "arrow") arrowHead(ctx, start, end, el.strokeWidth);
      if (startHead === "arrow") arrowHead(ctx, end, start, el.strokeWidth);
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

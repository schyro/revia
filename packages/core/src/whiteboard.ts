import * as Y from "yjs";
import { z } from "zod";
import { rankBetween, sortByRank } from "./order";
import { copyMapInto } from "./yjs-copy";

// The core tsconfig has neither DOM nor Node typings; every supported runtime provides this global.
declare const crypto: { randomUUID(): string };

/**
 * A whiteboard is a page entry with `whiteboard: true`. Its canvas lives in the page's own
 * doc (`page:<id>`), in the root map named below, keyed by element id. Each element is its
 * own nested Y.Map, so concurrent edits to different fields or elements merge. Z-order is a
 * fractional `rank`, never a position in an array.
 */
export const WHITEBOARD_MAP = "whiteboard";

export const whiteboardElementTypes = ["sticky", "text", "rect", "ellipse", "diamond", "line", "arrow", "draw", "image", "frame"] as const;
export type WhiteboardElementType = (typeof whiteboardElementTypes)[number];

/** Named colors; clients map them to theme-aware values. Unknown names render as `default`. */
export const whiteboardColors = ["default", "gray", "red", "orange", "yellow", "green", "blue", "purple", "pink"] as const;
export type WhiteboardColor = (typeof whiteboardColors)[number];

/** Font families for text; clients map them to installed fonts. */
export const whiteboardFonts = ["sans", "serif", "mono", "hand"] as const;
export type WhiteboardFont = (typeof whiteboardFonts)[number];

const Point = z.tuple([z.number(), z.number()]);

/**
 * One element. Fields that do not apply to a type are simply absent. Malformed optional
 * fields fall back to defaults; unknown fields are kept in the doc. Entries of an unknown
 * `type` fail validation and are skipped by `readElements` (newer clients' elements).
 */
export const WhiteboardElement = z.looseObject({
  id: z.string(),
  type: z.enum(whiteboardElementTypes),
  rank: z.string(),
  /** Top-left corner; for lines, arrows and drawings the origin of `points`. */
  x: z.number(),
  y: z.number(),
  w: z.number().catch(0),
  h: z.number().catch(0),
  /** Sticky note, text, shape label or frame name. */
  text: z.string().catch(""),
  /** Stroke and text color; a sticky note's paper color. */
  color: z.string().catch("default"),
  /** Shape fill color, or "none". */
  fill: z.string().catch("none"),
  strokeWidth: z.number().positive().catch(2),
  strokeStyle: z.enum(["solid", "dashed"]).catch("solid"),
  fontSize: z.number().positive().catch(20),
  /** Points relative to (x, y): two for lines and arrows, many for drawings. */
  points: z.array(Point).catch([]),
  /** Element a line or arrow end is attached to; its position then follows that element. */
  startId: z.string().optional().catch(undefined),
  endId: z.string().optional().catch(undefined),
  startHead: z.enum(["none", "arrow"]).optional().catch(undefined),
  endHead: z.enum(["none", "arrow"]).optional().catch(undefined),
  /** Image reference (`revia-local-image:<id>` on this device); never the bytes. */
  src: z.string().catch(""),
  // Text style, applied to the element's whole text.
  fontFamily: z.enum(whiteboardFonts).catch("sans"),
  bold: z.boolean().catch(false),
  italic: z.boolean().catch(false),
  underline: z.boolean().catch(false),
  strike: z.boolean().catch(false),
  /** Missing: left for text and notes, centered for shape labels. */
  align: z.enum(["left", "center", "right"]).optional().catch(undefined),
  /** Text color of notes and shape labels (`color` is a note's paper and a shape's stroke). */
  textColor: z.string().optional().catch(undefined),
  /** Background color behind the text, or "none". */
  highlight: z.string().catch("none"),
  /** A web address the element links to, or "". */
  link: z.string().catch(""),
  /** Locked elements cannot be moved, resized, edited or deleted until unlocked. */
  locked: z.boolean().catch(false),
});
export type WhiteboardElement = z.infer<typeof WhiteboardElement>;

/** Fields of a new element; id and rank are assigned when it is added. */
export type NewWhiteboardElement = Partial<Omit<WhiteboardElement, "rank">> & Pick<WhiteboardElement, "type" | "x" | "y">;

/** Fields to change; `undefined` removes a field. */
export type WhiteboardPatch = { id: string } & Partial<Record<string, unknown>>;

export function whiteboardMap(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(WHITEBOARD_MAP);
}

/** Every valid element in z-order (back to front). */
export function readElements(doc: Y.Doc): WhiteboardElement[] {
  const result: WhiteboardElement[] = [];
  whiteboardMap(doc).forEach((entry) => {
    if (!(entry instanceof Y.Map)) return;
    const parsed = WhiteboardElement.safeParse(entry.toJSON());
    if (parsed.success) result.push(parsed.data);
  });
  return sortByRank(result);
}

export function observeElements(doc: Y.Doc, cb: () => void): () => void {
  const map = whiteboardMap(doc);
  map.observeDeep(cb);
  return () => map.unobserveDeep(cb);
}

function topRank(doc: Y.Doc): string | null {
  let top: string | null = null;
  whiteboardMap(doc).forEach((entry) => {
    const rank = entry instanceof Y.Map ? entry.get("rank") : undefined;
    if (typeof rank === "string" && (top === null || rank > top)) top = rank;
  });
  return top;
}

function setFields(target: Y.Map<unknown>, fields: Record<string, unknown>) {
  for (const [key, value] of Object.entries(fields)) {
    if (key === "id") continue;
    if (value === undefined) target.delete(key);
    else target.set(key, value);
  }
}

/** Adds elements on top of everything, in the given order. Returns their ids. */
export function addElements(doc: Y.Doc, items: NewWhiteboardElement[]): string[] {
  const ids: string[] = [];
  doc.transact(() => {
    const map = whiteboardMap(doc);
    let rank = topRank(doc);
    for (const item of items) {
      const id = typeof item.id === "string" ? item.id : crypto.randomUUID();
      rank = rankBetween(rank, null);
      const entry = new Y.Map<unknown>();
      map.set(id, entry);
      entry.set("id", id);
      setFields(entry, { ...item, rank });
      ids.push(id);
    }
  });
  return ids;
}

/** Changes fields of existing elements in one transaction; missing ids are ignored. */
export function updateElements(doc: Y.Doc, patches: WhiteboardPatch[]): void {
  if (patches.length === 0) return;
  doc.transact(() => {
    const map = whiteboardMap(doc);
    for (const { id, ...fields } of patches) {
      const entry = map.get(id);
      if (entry instanceof Y.Map) setFields(entry, fields);
    }
  });
}

/**
 * Deletes elements. Lines and arrows attached to a deleted element keep their current
 * end position instead of jumping to a stale one.
 */
export function deleteElements(doc: Y.Doc, ids: Iterable<string>): void {
  const gone = new Set(ids);
  if (gone.size === 0) return;
  const elements = readElements(doc);
  const byId = new Map(elements.map((el) => [el.id, el]));
  const patches: WhiteboardPatch[] = [];
  for (const el of elements) {
    if (gone.has(el.id) || !isConnector(el)) continue;
    if (!(el.startId && gone.has(el.startId)) && !(el.endId && gone.has(el.endId))) continue;
    const ends = connectorEnds(el, byId);
    patches.push({
      id: el.id,
      ...connectorPoints(ends.start, ends.end),
      ...(el.startId && gone.has(el.startId) ? { startId: undefined } : {}),
      ...(el.endId && gone.has(el.endId) ? { endId: undefined } : {}),
    });
  }
  doc.transact(() => {
    updateElements(doc, patches);
    const map = whiteboardMap(doc);
    for (const id of gone) map.delete(id);
  });
}

/** Moves elements to the front or the back, keeping their order among themselves. */
export function reorderElements(doc: Y.Doc, ids: Iterable<string>, to: "front" | "back"): void {
  const moving = new Set(ids);
  const elements = readElements(doc);
  const selected = elements.filter((el) => moving.has(el.id));
  const rest = elements.filter((el) => !moving.has(el.id));
  if (selected.length === 0) return;
  doc.transact(() => {
    const map = whiteboardMap(doc);
    if (to === "front") {
      let rank = rest[rest.length - 1]?.rank ?? null;
      for (const el of selected) {
        rank = rankBetween(rank, null);
        map.get(el.id)?.set("rank", rank);
      }
    } else {
      let rank = rest[0]?.rank ?? null;
      for (const el of [...selected].reverse()) {
        rank = rankBetween(null, rank);
        map.get(el.id)?.set("rank", rank);
      }
    }
  });
}

/** Deletes every element, so a trashed whiteboard's content leaves later backups. */
export function clearWhiteboard(doc: Y.Doc): void {
  const map = whiteboardMap(doc);
  if (map.size === 0) return;
  doc.transact(() => {
    for (const key of [...map.keys()]) map.delete(key);
  });
}

/** Copies every element of `from` into `to` as new Yjs items, keeping ids (and so attachments). */
export function copyWhiteboard(from: Y.Doc, to: Y.Doc): void {
  const source = whiteboardMap(from);
  if (source.size === 0) return;
  to.transact(() => {
    const target = whiteboardMap(to);
    for (const [id, entry] of source.entries()) {
      if (!(entry instanceof Y.Map) || target.has(id)) continue;
      const copy = new Y.Map<unknown>();
      target.set(id, copy);
      copyMapInto(entry, copy);
    }
  });
}

// Geometry ------------------------------------------------------------------------------

export type Vec = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };

export function isConnector(el: Pick<WhiteboardElement, "type">): boolean {
  return el.type === "line" || el.type === "arrow";
}

/** Shapes a connector can attach to. */
export function isBindable(el: Pick<WhiteboardElement, "type">): boolean {
  return !isConnector(el) && el.type !== "draw" && el.type !== "frame";
}

/** Stored fields for a connector between two absolute points. */
export function connectorPoints(start: Vec, end: Vec): { x: number; y: number; points: [number, number][] } {
  return { x: start.x, y: start.y, points: [[0, 0], [end.x - start.x, end.y - start.y]] };
}

/** A box with non-negative size. */
export function normalizeBox(box: Box): Box {
  return {
    x: box.w < 0 ? box.x + box.w : box.x,
    y: box.h < 0 ? box.y + box.h : box.y,
    w: Math.abs(box.w),
    h: Math.abs(box.h),
  };
}

function storedEnd(el: WhiteboardElement, index: 0 | 1): Vec {
  const point = index === 0 ? el.points[0] : el.points[el.points.length - 1];
  return { x: el.x + (point?.[0] ?? 0), y: el.y + (point?.[1] ?? 0) };
}

const center = (box: Box): Vec => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** Gap between an attached connector end and the outline of its element. */
export const CONNECTOR_GAP = 6;

/**
 * Where the ray from the center of `target` toward `toward` leaves its outline, pushed
 * out by `gap`. Uses the real outline for ellipses and diamonds.
 */
export function outlinePoint(target: Pick<WhiteboardElement, "type" | "x" | "y" | "w" | "h">, toward: Vec, gap = CONNECTOR_GAP): Vec {
  const box = normalizeBox(target);
  const c = center(box);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return c;
  const hw = Math.max(box.w / 2, 1e-6);
  const hh = Math.max(box.h / 2, 1e-6);
  let s: number;
  if (target.type === "ellipse") s = 1 / Math.hypot(dx / hw, dy / hh);
  else if (target.type === "diamond") s = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else s = Math.min(Math.abs(dx) > 1e-9 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? hh / Math.abs(dy) : Infinity);
  return { x: c.x + dx * s + (dx / length) * gap, y: c.y + dy * s + (dy / length) * gap };
}

/** Absolute end points of a line or arrow; attached ends follow their element. */
export function connectorEnds(el: WhiteboardElement, byId: ReadonlyMap<string, WhiteboardElement>): { start: Vec; end: Vec } {
  const startTarget = el.startId ? byId.get(el.startId) : undefined;
  const endTarget = el.endId ? byId.get(el.endId) : undefined;
  const startAnchor = startTarget ? center(normalizeBox(startTarget)) : storedEnd(el, 0);
  const endAnchor = endTarget ? center(normalizeBox(endTarget)) : storedEnd(el, 1);
  return {
    start: startTarget ? outlinePoint(startTarget, endAnchor) : startAnchor,
    end: endTarget ? outlinePoint(endTarget, startAnchor) : endAnchor,
  };
}

/** Axis-aligned bounds of an element as drawn (without stroke width). */
export function elementBounds(el: WhiteboardElement, byId: ReadonlyMap<string, WhiteboardElement>): Box {
  if (isConnector(el)) {
    const { start, end } = connectorEnds(el, byId);
    return normalizeBox({ x: start.x, y: start.y, w: end.x - start.x, h: end.y - start.y });
  }
  if (el.type === "draw") {
    if (el.points.length === 0) return { x: el.x, y: el.y, w: 0, h: 0 };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [px, py] of el.points) {
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
    return { x: el.x + minX, y: el.y + minY, w: maxX - minX, h: maxY - minY };
  }
  return normalizeBox(el);
}

/** Bounds around several boxes, or null for none. */
export function unionBoxes(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function boxContains(outer: Box, inner: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

export function boxesIntersect(a: Box, b: Box): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

export function distanceToSegment(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Height of a frame's name label above the frame, in board units. */
export const FRAME_LABEL_HEIGHT = 22;

/**
 * Whether `p` hits the element. Unfilled shapes without text are hit on their outline
 * only, so the space inside them still reaches what lies behind. Frames are hit on
 * their border and name label.
 */
export function hitTest(el: WhiteboardElement, p: Vec, tolerance: number, byId: ReadonlyMap<string, WhiteboardElement>): boolean {
  const tol = tolerance + el.strokeWidth / 2;
  if (isConnector(el)) {
    const { start, end } = connectorEnds(el, byId);
    return distanceToSegment(p, start, end) <= tol;
  }
  if (el.type === "draw") {
    const pts = el.points.map(([x, y]) => ({ x: el.x + x, y: el.y + y }));
    if (pts.length === 1) return Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y) <= tol;
    for (let i = 1; i < pts.length; i++) if (distanceToSegment(p, pts[i - 1]!, pts[i]!) <= tol) return true;
    return false;
  }
  const box = normalizeBox(el);
  if (el.type === "frame") {
    const onLabel = p.x >= box.x && p.x <= box.x + Math.max(box.w, 40) && p.y >= box.y - FRAME_LABEL_HEIGHT && p.y < box.y;
    const grown = { x: box.x - tol, y: box.y - tol, w: box.w + tol * 2, h: box.h + tol * 2 };
    const inGrown = p.x >= grown.x && p.x <= grown.x + grown.w && p.y >= grown.y && p.y <= grown.y + grown.h;
    const shrunk = { x: box.x + tol, y: box.y + tol, w: box.w - tol * 2, h: box.h - tol * 2 };
    const inShrunk = p.x > shrunk.x && p.x < shrunk.x + shrunk.w && p.y > shrunk.y && p.y < shrunk.y + shrunk.h;
    return onLabel || (inGrown && !inShrunk);
  }
  if (el.type === "sticky" || el.type === "text" || el.type === "image") {
    return p.x >= box.x - tolerance && p.x <= box.x + box.w + tolerance && p.y >= box.y - tolerance && p.y <= box.y + box.h + tolerance;
  }
  // rect, ellipse, diamond
  const solid = el.fill !== "none" || el.text.trim() !== "";
  const c = center(box);
  const hw = box.w / 2;
  const hh = box.h / 2;
  // Normalized distance from the center: 1 on the outline.
  const norm = (dx: number, dy: number, w: number, h: number) => {
    if (w <= 0 || h <= 0) return Infinity;
    if (el.type === "ellipse") return Math.hypot(dx / w, dy / h);
    if (el.type === "diamond") return Math.abs(dx) / w + Math.abs(dy) / h;
    return Math.max(Math.abs(dx) / w, Math.abs(dy) / h);
  };
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  const outer = norm(dx, dy, hw + tol, hh + tol);
  if (outer > 1) return false;
  if (solid && norm(dx, dy, hw, hh) <= 1) return true;
  return norm(dx, dy, Math.max(hw - tol, 0), Math.max(hh - tol, 0)) >= 1;
}

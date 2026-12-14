import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import * as Y from "yjs";
import {
  addElements,
  boxContains,
  connectorEnds,
  connectorPoints,
  deleteElements,
  elementBounds,
  FRAME_LABEL_HEIGHT,
  hitTest,
  isBindable,
  isConnector,
  normalizeBox,
  observeElements,
  readElements,
  reorderElements,
  updateElements,
  type Box,
  type NewWhiteboardElement,
  type PageMeta,
  type Vec,
  type WhiteboardElement,
  type WhiteboardPatch,
} from "@revia/core";
import { undoable, undoIn, whiteboardScope } from "../../lib/undo";
import { saveExport } from "../../lib/transfer/save";
import { useTranslation } from "../../lib/i18n";
import { ImageCache, renderPng, storeImage } from "./assets";
import {
  contentBounds,
  drawElements,
  drawGrid,
  fontFor,
  LINE_HEIGHT,
  measureText,
  readTheme,
  SHAPE_PADDING,
  STICKY_PADDING,
  strokeColor,
  wrapText,
  type BoardTheme,
  type Viewport,
} from "./render";
import { ExportButton, StylePanel, Toolbar, ZoomControls, type BoardStyle, type Tool } from "./Controls";

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const HANDLE_PX = 8;
const HIT_PX = 6;
const STICKY_SIZE = 200;
const DEFAULT_SHAPE = { w: 160, h: 100 };
const DEFAULT_FRAME = { w: 640, h: 400 };
const CLIPBOARD_TYPE = "revia/whiteboard";

const DEFAULT_STYLE: BoardStyle = {
  color: "default",
  stickyColor: "yellow",
  fill: "none",
  strokeWidth: 2,
  strokeStyle: "solid",
  fontSize: 20,
};

type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const HANDLE_DIRS: Record<Handle, [number, number]> = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
};
const CORNERS: Handle[] = ["nw", "ne", "se", "sw"];

type Gesture =
  | { kind: "pan"; last: Vec }
  | { kind: "marquee"; origin: Vec; additive: ReadonlySet<string> }
  | { kind: "move"; origin: Vec; ids: string[]; moved: boolean }
  | {
      kind: "resize";
      id: string;
      handle: Handle;
      original: WhiteboardElement;
      box: Box;
    }
  | { kind: "end"; id: string; which: "start" | "end" }
  | {
      kind: "create";
      origin: Vec;
      type: "rect" | "ellipse" | "diamond" | "frame";
    }
  | {
      kind: "connect";
      origin: Vec;
      type: "line" | "arrow";
      startId: string | undefined;
    }
  | { kind: "draw"; points: Vec[] }
  | { kind: "erase" };

type Preview = {
  patches: Map<string, Partial<WhiteboardElement>>;
  draft: WhiteboardElement | null;
  faded: Set<string>;
  marquee: Box | null;
  bindTarget: string | null;
};

type Editing = { id: string; draft: WhiteboardElement | null };

const emptyPreview = (): Preview => ({
  patches: new Map(),
  draft: null,
  faded: new Set(),
  marquee: null,
  bindTarget: null,
});

function viewKey(pageId: string) {
  return `revia-whiteboard-view:${pageId}`;
}

function loadView(pageId: string): Viewport | null {
  try {
    const raw = JSON.parse(localStorage.getItem(viewKey(pageId)) ?? "null") as Viewport | null;
    if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) && Number.isFinite(raw.zoom) && raw.zoom > 0) return raw;
  } catch {
    // A malformed entry falls back to fitting the content.
  }
  return null;
}

/** A blank element of `type` with defaults filled in, for drafts that are not in the doc yet. */
function draftElement(fields: NewWhiteboardElement & { id?: string }): WhiteboardElement {
  return {
    id: fields.id ?? "draft",
    rank: "~",
    w: 0,
    h: 0,
    text: "",
    color: "default",
    fill: "none",
    strokeWidth: 2,
    strokeStyle: "solid",
    fontSize: 20,
    points: [],
    src: "",
    ...fields,
  } as WhiteboardElement;
}

const hasText = (el: WhiteboardElement) =>
  el.type === "sticky" || el.type === "text" || el.type === "rect" || el.type === "ellipse" || el.type === "diamond" || el.type === "frame";

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest("input, textarea, select"));
}

export function Whiteboard({ page, doc, title }: { page: PageMeta; doc: Y.Doc; title?: ReactNode }) {
  const t = useTranslation();
  const pageId = page.id;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [elements, setElements] = useState<WhiteboardElement[]>(() => readElements(doc));
  const elementsRef = useRef(elements);
  const [tool, setToolState] = useState<Tool>("select");
  const toolRef = useRef(tool);
  const [selection, setSelectionState] = useState<ReadonlySet<string>>(new Set());
  const selectionRef = useRef(selection);
  const [editing, setEditing] = useState<Editing | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const [style, setStyle] = useState<BoardStyle>(DEFAULT_STYLE);
  const styleRef = useRef(style);
  styleRef.current = style;
  const [zoom, setZoom] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [cursor, setCursor] = useState("default");

  const viewRef = useRef<Viewport>(loadView(pageId) ?? { x: 0, y: 0, zoom: 1 });
  const hadSavedView = useRef(loadView(pageId) !== null);
  const sizeRef = useRef({ width: 0, height: 0 });
  const gestureRef = useRef<Gesture | null>(null);
  const previewRef = useRef<Preview>(emptyPreview());
  const themeRef = useRef<BoardTheme>(readTheme());
  const spaceRef = useRef(false);
  const pointerRef = useRef<Vec | null>(null);
  const frameRef = useRef(0);
  const saveViewTimer = useRef(0);

  const scope = whiteboardScope(pageId);
  const commit = useCallback(<T,>(fn: () => T) => undoable(scope, [doc], fn), [scope, doc]);

  const setTool = useCallback((next: Tool) => {
    toolRef.current = next;
    setToolState(next);
  }, []);

  const setSelection = useCallback((next: ReadonlySet<string>) => {
    selectionRef.current = next;
    setSelectionState(next);
  }, []);

  // Rendering -----------------------------------------------------------------------------

  /** Elements as shown: the doc's with in-progress changes and the draft applied. */
  const displayed = useCallback((): WhiteboardElement[] => {
    const { patches, draft } = previewRef.current;
    const editingDraft = editingRef.current?.draft;
    let list = elementsRef.current;
    if (patches.size > 0) list = list.map((el) => (patches.has(el.id) ? ({ ...el, ...patches.get(el.id) } as WhiteboardElement) : el));
    if (draft) list = [...list, draft];
    if (editingDraft) list = [...list, editingDraft];
    return list;
  }, []);

  const images = useMemo(() => new ImageCache(() => requestDraw()), []);

  const draw = useCallback(() => {
    frameRef.current = 0;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = sizeRef.current;
    const view = viewRef.current;
    const theme = themeRef.current;
    const list = displayed();
    const byId = new Map(list.map((el) => [el.id, el]));
    const preview = previewRef.current;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    drawGrid(ctx, view, width, height, theme);

    ctx.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, dpr * view.x, dpr * view.y);
    drawElements(ctx, list, {
      byId,
      theme,
      images: images.images,
      editingId: editingRef.current?.id ?? null,
      faded: preview.faded,
      frameName: t("whiteboard.frame"),
    });

    // Selection chrome is drawn in screen pixels so it stays crisp at any zoom.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const toScreen = (b: Box): Box => ({
      x: b.x * view.zoom + view.x,
      y: b.y * view.zoom + view.y,
      w: b.w * view.zoom,
      h: b.h * view.zoom,
    });
    ctx.strokeStyle = theme.accent;
    ctx.fillStyle = theme.panel;
    ctx.lineWidth = 1;
    const selected = list.filter((el) => selectionRef.current.has(el.id));
    for (const el of selected) {
      if (isConnector(el)) continue;
      const b = toScreen(elementBounds(el, byId));
      ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
    }
    if (selected.length === 1 && !gestureRef.current) {
      const el = selected[0]!;
      if (isConnector(el)) {
        const { start, end } = connectorEnds(el, byId);
        for (const p of [start, end]) {
          ctx.beginPath();
          ctx.arc(p.x * view.zoom + view.x, p.y * view.zoom + view.y, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else {
        for (const handle of handlesFor(el)) {
          const p = handlePoint(toScreen(elementBounds(el, byId)), handle);
          ctx.beginPath();
          ctx.rect(p.x - HANDLE_PX / 2, p.y - HANDLE_PX / 2, HANDLE_PX, HANDLE_PX);
          ctx.fill();
          ctx.stroke();
        }
      }
    } else if (selected.length > 1) {
      const all = selected.map((el) => elementBounds(el, byId));
      const minX = Math.min(...all.map((b) => b.x));
      const minY = Math.min(...all.map((b) => b.y));
      const b = toScreen({
        x: minX,
        y: minY,
        w: Math.max(...all.map((b) => b.x + b.w)) - minX,
        h: Math.max(...all.map((b) => b.y + b.h)) - minY,
      });
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(b.x - 8, b.y - 8, b.w + 16, b.h + 16);
      ctx.setLineDash([]);
    }
    if (preview.bindTarget) {
      const target = byId.get(preview.bindTarget);
      if (target) {
        const b = toScreen(elementBounds(target, byId));
        ctx.lineWidth = 2;
        ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
      }
    }
    if (preview.marquee) {
      const b = toScreen(normalizeBox(preview.marquee));
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = theme.accent;
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.globalAlpha = 1;
      ctx.strokeRect(b.x, b.y, b.w, b.h);
    }
  }, [displayed, images, t]);

  const requestDraw = useCallback(() => {
    if (!frameRef.current) frameRef.current = requestAnimationFrame(draw);
  }, [draw]);

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  // Doc -> state.
  useEffect(() => {
    const sync = () => {
      const next = readElements(doc);
      elementsRef.current = next;
      setElements(next);
      images.request(next.filter((el) => el.type === "image").map((el) => el.src));
      // Drop selected ids that no longer exist (undo, another window).
      const ids = new Set(next.map((el) => el.id));
      const kept = [...selectionRef.current].filter((id) => ids.has(id));
      if (kept.length !== selectionRef.current.size) setSelection(new Set(kept));
      requestDraw();
    };
    sync();
    return observeElements(doc, sync);
  }, [doc, images, requestDraw, setSelection]);

  useEffect(() => requestDraw(), [selection, editing, requestDraw]);

  // Theme changes repaint with the new colors.
  useEffect(() => {
    const observer = new MutationObserver(() => {
      themeRef.current = readTheme();
      requestDraw();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-mode", "style", "class"],
    });
    return () => observer.disconnect();
  }, [requestDraw]);

  // Viewport ------------------------------------------------------------------------------

  const setView = useCallback(
    (next: Viewport) => {
      viewRef.current = next;
      setZoom(next.zoom);
      requestDraw();
      window.clearTimeout(saveViewTimer.current);
      saveViewTimer.current = window.setTimeout(() => localStorage.setItem(viewKey(pageId), JSON.stringify(viewRef.current)), 300);
    },
    [pageId, requestDraw],
  );

  const zoomAt = useCallback(
    (next: number, screen: Vec) => {
      const view = viewRef.current;
      const zoomTo = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
      const wx = (screen.x - view.x) / view.zoom;
      const wy = (screen.y - view.y) / view.zoom;
      setView({
        zoom: zoomTo,
        x: screen.x - wx * zoomTo,
        y: screen.y - wy * zoomTo,
      });
    },
    [setView],
  );

  const fitTo = useCallback(
    (box: Box | null) => {
      const { width, height } = sizeRef.current;
      if (!box || width === 0) {
        setView({ x: width / 2, y: height / 2, zoom: 1 });
        return;
      }
      const margin = 64;
      const z = Math.min(1, Math.max(MIN_ZOOM, Math.min((width - margin * 2) / Math.max(box.w, 1), (height - margin * 2) / Math.max(box.h, 1))));
      setView({
        zoom: z,
        x: width / 2 - (box.x + box.w / 2) * z,
        y: height / 2 - (box.y + box.h / 2) * z,
      });
    },
    [setView],
  );

  const fitContent = useCallback(() => {
    const list = elementsRef.current;
    fitTo(contentBounds(list, new Map(list.map((el) => [el.id, el]))));
  }, [fitTo]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    let first = true;
    const resize = () => {
      const { width, height } = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      sizeRef.current = { width, height };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      if (first && width > 0) {
        first = false;
        if (hadSavedView.current) setZoom(viewRef.current.zoom);
        else fitContent();
      }
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    return () => observer.disconnect();
  }, [draw, fitContent]);

  const toWorld = useCallback((clientX: number, clientY: number): Vec => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const view = viewRef.current;
    return {
      x: (clientX - rect.left - view.x) / view.zoom,
      y: (clientY - rect.top - view.y) / view.zoom,
    };
  }, []);

  // Hit testing ---------------------------------------------------------------------------

  const elementAt = useCallback(
    (p: Vec, filter: (el: WhiteboardElement) => boolean = () => true): WhiteboardElement | null => {
      const list = displayed();
      const byId = new Map(list.map((el) => [el.id, el]));
      const tolerance = HIT_PX / viewRef.current.zoom;
      // Frames sit under everything else, so they are hit last.
      for (const pass of [false, true]) {
        for (let i = list.length - 1; i >= 0; i--) {
          const el = list[i]!;
          if ((el.type === "frame") !== pass || !filter(el)) continue;
          if (hitTest(el, p, tolerance, byId)) return el;
        }
      }
      return null;
    },
    [displayed],
  );

  /** The element a connector end dropped at `p` attaches to. */
  const bindTargetAt = useCallback(
    (p: Vec, exclude: string): WhiteboardElement | null => {
      const list = displayed();
      const byId = new Map(list.map((el) => [el.id, el]));
      const pad = 8 / viewRef.current.zoom;
      for (let i = list.length - 1; i >= 0; i--) {
        const el = list[i]!;
        if (el.id === exclude || el.id === "draft" || !isBindable(el)) continue;
        const b = elementBounds(el, byId);
        if (p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad) return el;
      }
      return null;
    },
    [displayed],
  );

  const handleAt = useCallback(
    (clientX: number, clientY: number): { id: string; handle: Handle | "start" | "end" } | null => {
      if (selectionRef.current.size !== 1) return null;
      const [id] = selectionRef.current;
      const list = displayed();
      const byId = new Map(list.map((el) => [el.id, el]));
      const el = byId.get(id!);
      if (!el) return null;
      const rect = canvasRef.current!.getBoundingClientRect();
      const view = viewRef.current;
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const near = (p: Vec) => Math.abs(p.x - sx) <= HANDLE_PX && Math.abs(p.y - sy) <= HANDLE_PX;
      if (isConnector(el)) {
        const { start, end } = connectorEnds(el, byId);
        if (near({ x: end.x * view.zoom + view.x, y: end.y * view.zoom + view.y })) return { id: el.id, handle: "end" };
        if (
          near({
            x: start.x * view.zoom + view.x,
            y: start.y * view.zoom + view.y,
          })
        )
          return { id: el.id, handle: "start" };
        return null;
      }
      const b = elementBounds(el, byId);
      const screen = {
        x: b.x * view.zoom + view.x,
        y: b.y * view.zoom + view.y,
        w: b.w * view.zoom,
        h: b.h * view.zoom,
      };
      for (const handle of handlesFor(el)) if (near(handlePoint(screen, handle))) return { id: el.id, handle };
      return null;
    },
    [displayed],
  );

  // Editing text --------------------------------------------------------------------------

  const startEditing = useCallback(
    (el: WhiteboardElement, draft = false) => {
      if (!hasText(el)) return;
      setSelection(draft ? new Set() : new Set([el.id]));
      setEditing({ id: el.id, draft: draft ? el : null });
    },
    [setSelection],
  );

  const finishEditing = useCallback(
    (text: string) => {
      const current = editingRef.current;
      if (!current) return;
      editingRef.current = null;
      setEditing(null);
      // The text area goes away; keep keyboard shortcuts working on the board. Finished
      // from the keyboard, the text area still has focus: take it over at once. Finished by
      // a blur, focus is moving elsewhere: only take it if it went nowhere.
      const container = containerRef.current;
      const active = document.activeElement;
      if (container && active instanceof HTMLTextAreaElement && container.contains(active)) container.focus({ preventScroll: true });
      else
        window.setTimeout(() => {
          const now = document.activeElement;
          if (!now || now === document.body) containerRef.current?.focus({ preventScroll: true });
        });
      const el = current.draft ?? elementsRef.current.find((e) => e.id === current.id);
      if (!el) return;
      const size = el.type === "text" ? measureText(text, el.fontSize, themeRef.current) : null;
      if (current.draft) {
        // An empty new text element is not kept; an empty sticky note is.
        if (el.type === "text" && text.trim() === "") return;
        const { id: _id, rank: _rank, ...fields } = current.draft;
        const [id] = commit(() => addElements(doc, [{ ...fields, text, ...(size ?? {}) }]));
        setSelection(new Set([id!]));
        return;
      }
      if (el.type === "text" && text.trim() === "") {
        commit(() => deleteElements(doc, [el.id]));
        setSelection(new Set());
        return;
      }
      if (text !== el.text) commit(() => updateElements(doc, [{ id: el.id, text, ...(size ?? {}) }]));
    },
    [commit, doc, setSelection],
  );

  // Changes -------------------------------------------------------------------------------

  const insertElements = useCallback(
    (items: NewWhiteboardElement[]) => {
      const ids = commit(() => addElements(doc, items));
      setSelection(new Set(ids));
      return ids;
    },
    [commit, doc, setSelection],
  );

  const deleteSelection = useCallback(() => {
    const ids = [...selectionRef.current];
    if (ids.length === 0) return;
    commit(() => deleteElements(doc, ids));
    setSelection(new Set());
  }, [commit, doc, setSelection]);

  /** Copies of elements with new ids; attachments between copied elements move along. */
  const cloneElements = useCallback((source: WhiteboardElement[], offset: Vec, all: WhiteboardElement[]): NewWhiteboardElement[] => {
    const byId = new Map(all.map((el) => [el.id, el]));
    const ids = new Map(source.map((el) => [el.id, crypto.randomUUID()]));
    return source.map((el) => {
      const { rank: _rank, ...fields } = el;
      const copy: NewWhiteboardElement = {
        ...fields,
        id: ids.get(el.id)!,
        x: el.x + offset.x,
        y: el.y + offset.y,
      };
      if (isConnector(el)) {
        const keepStart = el.startId && ids.has(el.startId);
        const keepEnd = el.endId && ids.has(el.endId);
        const ends = connectorEnds(el, byId);
        Object.assign(
          copy,
          connectorPoints({ x: ends.start.x + offset.x, y: ends.start.y + offset.y }, { x: ends.end.x + offset.x, y: ends.end.y + offset.y }),
          {
            startId: keepStart ? ids.get(el.startId!) : undefined,
            endId: keepEnd ? ids.get(el.endId!) : undefined,
          },
        );
      }
      return copy;
    });
  }, []);

  const duplicateSelection = useCallback(() => {
    const all = elementsRef.current;
    const source = all.filter((el) => selectionRef.current.has(el.id));
    if (source.length > 0) insertElements(cloneElements(source, { x: 24, y: 24 }, all));
  }, [cloneElements, insertElements]);

  const patchSelection = useCallback(
    (patch: (el: WhiteboardElement) => Partial<WhiteboardElement> | null) => {
      const patches: WhiteboardPatch[] = [];
      for (const el of elementsRef.current) {
        if (!selectionRef.current.has(el.id)) continue;
        const change = patch(el);
        if (!change) continue;
        const next = { ...el, ...change };
        // Free text keeps its box fitted to its text.
        const size = el.type === "text" && "fontSize" in change ? measureText(next.text, next.fontSize, themeRef.current) : {};
        patches.push({ id: el.id, ...change, ...size });
      }
      if (patches.length > 0) commit(() => updateElements(doc, patches));
    },
    [commit, doc],
  );

  const changeStyle = useCallback(
    (change: Partial<BoardStyle>) => {
      setStyle((current) => ({ ...current, ...change }));
      patchSelection((el) => {
        const patch: Partial<WhiteboardElement> = {};
        if (change.stickyColor !== undefined && el.type === "sticky") patch.color = change.stickyColor;
        if (change.color !== undefined && el.type !== "sticky" && el.type !== "image" && el.type !== "frame") patch.color = change.color;
        if (change.fill !== undefined && (el.type === "rect" || el.type === "ellipse" || el.type === "diamond")) patch.fill = change.fill;
        if (
          change.strokeWidth !== undefined &&
          (isConnector(el) || el.type === "draw" || el.type === "rect" || el.type === "ellipse" || el.type === "diamond")
        ) {
          patch.strokeWidth = change.strokeWidth;
        }
        if (
          change.strokeStyle !== undefined &&
          (isConnector(el) || el.type === "draw" || el.type === "rect" || el.type === "ellipse" || el.type === "diamond")
        ) {
          patch.strokeStyle = change.strokeStyle;
        }
        if (change.fontSize !== undefined && hasText(el) && el.type !== "frame") patch.fontSize = change.fontSize;
        return Object.keys(patch).length > 0 ? patch : null;
      });
    },
    [patchSelection],
  );

  const setHeads = useCallback(
    (which: "startHead" | "endHead", value: "none" | "arrow") => patchSelection((el) => (isConnector(el) ? { [which]: value } : null)),
    [patchSelection],
  );

  const reorder = useCallback(
    (to: "front" | "back") => {
      const ids = [...selectionRef.current];
      if (ids.length > 0) commit(() => reorderElements(doc, ids, to));
    },
    [commit, doc],
  );

  const addImageFiles = useCallback(
    async (files: File[], at?: Vec) => {
      const { width, height } = sizeRef.current;
      const view = viewRef.current;
      let point = at ?? {
        x: (width / 2 - view.x) / view.zoom,
        y: (height / 2 - view.y) / view.zoom,
      };
      const added: NewWhiteboardElement[] = [];
      for (const file of files) {
        try {
          const image = await storeImage(file);
          added.push({
            type: "image",
            src: image.src,
            x: point.x - image.w / 2,
            y: point.y - image.h / 2,
            w: image.w,
            h: image.h,
          });
          point = { x: point.x + 24, y: point.y + 24 };
        } catch (error) {
          setNotice(error instanceof Error ? error.message : t("whiteboard.imageFailed"));
        }
      }
      if (added.length > 0) {
        insertElements(added);
        setTool("select");
      }
    },
    [insertElements, setTool, t],
  );

  const exportPng = useCallback(async () => {
    const all = elementsRef.current;
    const selected = all.filter((el) => selectionRef.current.has(el.id));
    const targets = selected.length > 0 ? selected : all;
    if (targets.length === 0) {
      setNotice(t("whiteboard.exportEmpty"));
      return;
    }
    try {
      const data = await renderPng(all, targets, themeRef.current, images.images, t("whiteboard.frame"));
      if (!data) return;
      const name = (page.title.trim() || t("whiteboard.title")).replace(/[\\/:*?"<>|]+/g, "-");
      await saveExport({ fileName: `${name}.png`, mime: "image/png", data });
    } catch (error) {
      console.error("Could not export the whiteboard", error);
      setNotice(t("whiteboard.exportFailed"));
    }
  }, [images, page.title, t]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Pointer -------------------------------------------------------------------------------

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (editingRef.current) return;
    // Focus is managed here: the default mousedown focus change would take it away from a
    // text editor opened by this press.
    event.preventDefault();
    containerRef.current?.focus({ preventScroll: true });
    const p = toWorld(event.clientX, event.clientY);
    pointerRef.current = p;
    const current = toolRef.current;
    if (event.button === 1 || (event.button === 0 && (current === "hand" || spaceRef.current))) {
      event.currentTarget.setPointerCapture(event.pointerId);
      gestureRef.current = {
        kind: "pan",
        last: { x: event.clientX, y: event.clientY },
      };
      setCursor("grabbing");
      return;
    }
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const s = styleRef.current;

    switch (current) {
      case "select": {
        const handle = handleAt(event.clientX, event.clientY);
        if (handle) {
          const el = elementsRef.current.find((e) => e.id === handle.id)!;
          if (handle.handle === "start" || handle.handle === "end")
            gestureRef.current = {
              kind: "end",
              id: el.id,
              which: handle.handle,
            };
          else
            gestureRef.current = {
              kind: "resize",
              id: el.id,
              handle: handle.handle,
              original: el,
              box: elementBounds(el, new Map(elementsRef.current.map((e) => [e.id, e]))),
            };
          requestDraw();
          return;
        }
        const hit = elementAt(p);
        if (hit) {
          let next = selectionRef.current;
          if (event.shiftKey) {
            next = new Set(next);
            if (next.has(hit.id)) (next as Set<string>).delete(hit.id);
            else (next as Set<string>).add(hit.id);
            setSelection(next);
            if (!next.has(hit.id)) return;
          } else if (!next.has(hit.id)) {
            next = new Set([hit.id]);
            setSelection(next);
          }
          gestureRef.current = {
            kind: "move",
            origin: p,
            ids: withFrameContents([...next], elementsRef.current),
            moved: false,
          };
          return;
        }
        const additive = event.shiftKey ? selectionRef.current : new Set<string>();
        if (!event.shiftKey) setSelection(new Set());
        gestureRef.current = { kind: "marquee", origin: p, additive };
        return;
      }
      case "sticky": {
        const el = draftElement({
          id: crypto.randomUUID(),
          type: "sticky",
          x: p.x - STICKY_SIZE / 2,
          y: p.y - STICKY_SIZE / 2,
          w: STICKY_SIZE,
          h: STICKY_SIZE,
          color: s.stickyColor,
          fontSize: s.fontSize,
        });
        setTool("select");
        startEditing(el, true);
        return;
      }
      case "text": {
        const el = draftElement({
          id: crypto.randomUUID(),
          type: "text",
          x: p.x,
          y: p.y - (s.fontSize * LINE_HEIGHT) / 2,
          color: s.color,
          fontSize: s.fontSize,
        });
        setTool("select");
        startEditing(el, true);
        return;
      }
      case "rect":
      case "ellipse":
      case "diamond":
      case "frame":
        gestureRef.current = { kind: "create", origin: p, type: current };
        return;
      case "line":
      case "arrow": {
        const target = bindTargetAt(p, "draft");
        gestureRef.current = {
          kind: "connect",
          origin: p,
          type: current,
          startId: target?.id,
        };
        return;
      }
      case "draw":
        gestureRef.current = { kind: "draw", points: [p] };
        return;
      case "eraser": {
        gestureRef.current = { kind: "erase" };
        const hit = elementAt(p);
        if (hit) previewRef.current.faded.add(hit.id);
        requestDraw();
        return;
      }
      case "image":
        return;
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const p = toWorld(event.clientX, event.clientY);
    pointerRef.current = p;
    const gesture = gestureRef.current;
    const preview = previewRef.current;
    const s = styleRef.current;
    if (!gesture) {
      updateHoverCursor(event.clientX, event.clientY, p);
      return;
    }
    switch (gesture.kind) {
      case "pan": {
        const view = viewRef.current;
        setView({
          ...view,
          x: view.x + event.clientX - gesture.last.x,
          y: view.y + event.clientY - gesture.last.y,
        });
        gesture.last = { x: event.clientX, y: event.clientY };
        return;
      }
      case "marquee": {
        preview.marquee = {
          x: gesture.origin.x,
          y: gesture.origin.y,
          w: p.x - gesture.origin.x,
          h: p.y - gesture.origin.y,
        };
        const box = normalizeBox(preview.marquee);
        const byId = new Map(elementsRef.current.map((el) => [el.id, el]));
        const inside = elementsRef.current.filter((el) => boxContains(box, elementBounds(el, byId))).map((el) => el.id);
        setSelection(new Set([...gesture.additive, ...inside]));
        requestDraw();
        return;
      }
      case "move": {
        const dx = p.x - gesture.origin.x;
        const dy = p.y - gesture.origin.y;
        if (!gesture.moved && Math.hypot(dx, dy) * viewRef.current.zoom < 3) return;
        gesture.moved = true;
        preview.patches = movePatches(elementsRef.current, gesture.ids, dx, dy);
        requestDraw();
        return;
      }
      case "resize": {
        preview.patches = new Map([[gesture.id, resizePatch(gesture.original, gesture.box, gesture.handle, p, event.shiftKey, themeRef.current)]]);
        requestDraw();
        return;
      }
      case "end": {
        const el = elementsRef.current.find((e) => e.id === gesture.id);
        if (!el) return;
        const byId = new Map(elementsRef.current.map((e) => [e.id, e]));
        const target = bindTargetAt(p, el.id);
        const ends = connectorEnds(el, byId);
        const start = gesture.which === "start" ? p : ends.start;
        const end = gesture.which === "end" ? p : ends.end;
        preview.patches = new Map([
          [
            el.id,
            {
              ...connectorPoints(start, end),
              [gesture.which === "start" ? "startId" : "endId"]: target?.id,
            },
          ],
        ]);
        preview.bindTarget = target?.id ?? null;
        requestDraw();
        return;
      }
      case "create": {
        let w = p.x - gesture.origin.x;
        let h = p.y - gesture.origin.y;
        if (event.shiftKey) {
          const side = Math.max(Math.abs(w), Math.abs(h));
          w = Math.sign(w || 1) * side;
          h = Math.sign(h || 1) * side;
        }
        const box = normalizeBox({
          x: gesture.origin.x,
          y: gesture.origin.y,
          w,
          h,
        });
        preview.draft = draftElement({
          type: gesture.type,
          ...box,
          ...(gesture.type === "frame"
            ? {}
            : {
                color: s.color,
                fill: s.fill,
                strokeWidth: s.strokeWidth,
                strokeStyle: s.strokeStyle,
                fontSize: s.fontSize,
              }),
        });
        requestDraw();
        return;
      }
      case "connect": {
        const target = bindTargetAt(p, "draft");
        const endId = target && target.id !== gesture.startId ? target.id : undefined;
        preview.draft = draftElement({
          type: gesture.type,
          ...connectorPoints(gesture.origin, p),
          startId: gesture.startId,
          endId,
          color: s.color,
          strokeWidth: s.strokeWidth,
          strokeStyle: s.strokeStyle,
        });
        preview.bindTarget = endId ?? null;
        requestDraw();
        return;
      }
      case "draw": {
        const last = gesture.points[gesture.points.length - 1]!;
        if (Math.hypot(p.x - last.x, p.y - last.y) * viewRef.current.zoom < 2) return;
        gesture.points.push(p);
        const [first] = gesture.points;
        preview.draft = draftElement({
          type: "draw",
          x: first!.x,
          y: first!.y,
          points: gesture.points.map((q) => [q.x - first!.x, q.y - first!.y] as [number, number]),
          color: s.color,
          strokeWidth: s.strokeWidth,
          strokeStyle: s.strokeStyle,
        });
        requestDraw();
        return;
      }
      case "erase": {
        const hit = elementAt(p);
        if (hit && !preview.faded.has(hit.id)) {
          preview.faded.add(hit.id);
          requestDraw();
        }
        return;
      }
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const gesture = gestureRef.current;
    gestureRef.current = null;
    const preview = previewRef.current;
    previewRef.current = emptyPreview();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!gesture) return;
    const s = styleRef.current;

    switch (gesture.kind) {
      case "pan":
        setCursor(toolRef.current === "hand" || spaceRef.current ? "grab" : "default");
        break;
      case "move":
      case "resize":
      case "end": {
        const patches = [...preview.patches].map(([id, patch]) => ({
          id,
          ...patch,
        }));
        if (patches.length > 0) commit(() => updateElements(doc, patches));
        break;
      }
      case "create": {
        let fields = preview.draft;
        if (!fields || fields.w * viewRef.current.zoom < 4 || fields.h * viewRef.current.zoom < 4) {
          // A click places an element of the default size.
          const size = gesture.type === "frame" ? DEFAULT_FRAME : DEFAULT_SHAPE;
          fields = draftElement({
            type: gesture.type,
            x: gesture.origin.x - size.w / 2,
            y: gesture.origin.y - size.h / 2,
            ...size,
            ...(gesture.type === "frame"
              ? {}
              : {
                  color: s.color,
                  fill: s.fill,
                  strokeWidth: s.strokeWidth,
                  strokeStyle: s.strokeStyle,
                  fontSize: s.fontSize,
                }),
          });
        }
        const { id: _id, rank: _rank, ...rest } = fields;
        insertElements([rest]);
        setTool("select");
        break;
      }
      case "connect": {
        const draft = preview.draft;
        if (!draft) break;
        const [dx, dy] = draft.points[1] ?? [0, 0];
        if (Math.hypot(dx, dy) * viewRef.current.zoom < 6) break;
        const { id: _id, rank: _rank, ...rest } = draft;
        insertElements([rest]);
        setTool("select");
        break;
      }
      case "draw": {
        const draft =
          preview.draft ??
          draftElement({
            type: "draw",
            x: gesture.points[0]!.x,
            y: gesture.points[0]!.y,
            points: [[0, 0]],
            color: s.color,
            strokeWidth: s.strokeWidth,
            strokeStyle: s.strokeStyle,
          });
        const { id: _id, rank: _rank, ...rest } = draft;
        commit(() => addElements(doc, [rest]));
        break;
      }
      case "erase":
        if (preview.faded.size > 0) commit(() => deleteElements(doc, preview.faded));
        break;
      case "marquee":
        break;
    }
    requestDraw();
  };

  const updateHoverCursor = (clientX: number, clientY: number, p: Vec) => {
    const current = toolRef.current;
    if (current === "hand" || spaceRef.current) return setCursor("grab");
    if (current !== "select") return setCursor(current === "text" ? "text" : "crosshair");
    const handle = handleAt(clientX, clientY);
    if (handle) {
      const h = handle.handle;
      return setCursor(
        h === "start" || h === "end"
          ? "pointer"
          : h === "n" || h === "s"
            ? "ns-resize"
            : h === "e" || h === "w"
              ? "ew-resize"
              : h === "nw" || h === "se"
                ? "nwse-resize"
                : "nesw-resize",
      );
    }
    setCursor(elementAt(p) ? "move" : "default");
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    if (editingRef.current) return;
    const p = toWorld(event.clientX, event.clientY);
    const hit = elementAt(p);
    if (hit && hasText(hit)) {
      startEditing(hit);
      return;
    }
    if (!hit && toolRef.current === "select") {
      const s = styleRef.current;
      startEditing(
        draftElement({
          id: crypto.randomUUID(),
          type: "text",
          x: p.x,
          y: p.y - (s.fontSize * LINE_HEIGHT) / 2,
          color: s.color,
          fontSize: s.fontSize,
        }),
        true,
      );
    }
  };

  // Wheel: pan, and zoom with Ctrl (also trackpad pinch).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onWheel = (event: WheelEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("[data-board-ui]")) return;
      event.preventDefault();
      const rect = container.getBoundingClientRect();
      const view = viewRef.current;
      if (event.ctrlKey || event.metaKey) {
        zoomAt(view.zoom * Math.exp(-event.deltaY * 0.01), {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        });
        return;
      }
      const dx = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
      const dy = event.shiftKey && event.deltaX === 0 ? 0 : event.deltaY;
      setView({ ...view, x: view.x - dx, y: view.y - dy });
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, [setView, zoomAt]);

  // Keyboard ------------------------------------------------------------------------------

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isTyping(event.target) || editingRef.current) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (event.key === " ") {
      event.preventDefault();
      if (!spaceRef.current) {
        spaceRef.current = true;
        if (!gestureRef.current) setCursor("grab");
      }
      return;
    }
    if (mod && key === "a") {
      event.preventDefault();
      setSelection(new Set(elementsRef.current.map((el) => el.id)));
      return;
    }
    if (mod && key === "d") {
      event.preventDefault();
      duplicateSelection();
      return;
    }
    if (mod && (event.key === "]" || event.key === "[")) {
      event.preventDefault();
      reorder(event.key === "]" ? "front" : "back");
      return;
    }
    if (mod || event.altKey) return;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      deleteSelection();
      return;
    }
    if (event.key === "Escape") {
      setSelection(new Set());
      setTool("select");
      return;
    }
    if (event.key === "Enter" && selectionRef.current.size === 1) {
      const el = elementsRef.current.find((e) => selectionRef.current.has(e.id));
      if (el && hasText(el)) {
        event.preventDefault();
        startEditing(el);
      }
      return;
    }
    if (event.key.startsWith("Arrow") && selectionRef.current.size > 0) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
      const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      const patches = movePatches(elementsRef.current, [...selectionRef.current], dx, dy);
      commit(() =>
        updateElements(
          doc,
          [...patches].map(([id, patch]) => ({ id, ...patch })),
        ),
      );
      return;
    }
    if (event.shiftKey && event.code === "Digit1") {
      event.preventDefault();
      fitContent();
      return;
    }
    if (event.shiftKey && event.code === "Digit0") {
      event.preventDefault();
      zoomAt(1, {
        x: sizeRef.current.width / 2,
        y: sizeRef.current.height / 2,
      });
      return;
    }
    if (event.shiftKey) return;
    const shortcut = TOOL_KEYS[key];
    if (shortcut) {
      event.preventDefault();
      if (shortcut === "image") fileRef.current?.click();
      else setTool(shortcut);
    }
  };

  const onKeyUp = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === " ") {
      spaceRef.current = false;
      if (!gestureRef.current) setCursor(toolRef.current === "hand" ? "grab" : "default");
    }
  };

  // Clipboard: the board's own format as text, images from the system clipboard.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const copy = (event: ClipboardEvent, cut: boolean) => {
      if (document.activeElement !== container || editingRef.current) return;
      const all = elementsRef.current;
      const selected = all.filter((el) => selectionRef.current.has(el.id));
      if (selected.length === 0 || !event.clipboardData) return;
      event.preventDefault();
      const byId = new Map(all.map((el) => [el.id, el]));
      // Attached connector ends are stored where they are drawn, so a paste without the
      // attached element keeps the same picture.
      const portable = selected.map((el) =>
        isConnector(el)
          ? {
              ...el,
              ...(() => {
                const e = connectorEnds(el, byId);
                return connectorPoints(e.start, e.end);
              })(),
            }
          : el,
      );
      event.clipboardData.setData("text/plain", JSON.stringify({ type: CLIPBOARD_TYPE, elements: portable }));
      if (cut) deleteSelection();
    };
    const onCopy = (event: ClipboardEvent) => copy(event, false);
    const onCut = (event: ClipboardEvent) => copy(event, true);
    const onPaste = (event: ClipboardEvent) => {
      if (document.activeElement !== container || editingRef.current || !event.clipboardData) return;
      const files = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
      const at = pointerRef.current ?? undefined;
      if (files.length > 0) {
        event.preventDefault();
        void addImageFiles(files, at);
        return;
      }
      const text = event.clipboardData.getData("text/plain");
      if (!text) return;
      event.preventDefault();
      const view = viewRef.current;
      const center = at ?? {
        x: (sizeRef.current.width / 2 - view.x) / view.zoom,
        y: (sizeRef.current.height / 2 - view.y) / view.zoom,
      };
      const parsed = parseClipboard(text);
      if (parsed) {
        const source = parsed.flatMap((raw) => {
          const el = draftElement(raw);
          return typeof el.id === "string" && typeof el.x === "number" && typeof el.y === "number" ? [el] : [];
        });
        const byId = new Map(source.map((el) => [el.id, el]));
        const bounds = contentBounds(source, byId);
        if (!bounds) return;
        const offset = {
          x: center.x - (bounds.x + bounds.w / 2),
          y: center.y - (bounds.y + bounds.h / 2),
        };
        insertElements(cloneElements(source, offset, source));
        return;
      }
      const s = styleRef.current;
      const size = measureText(text, s.fontSize, themeRef.current);
      insertElements([
        {
          type: "text",
          text,
          x: center.x - size.w / 2,
          y: center.y - size.h / 2,
          ...size,
          color: s.color,
          fontSize: s.fontSize,
        },
      ]);
    };
    // Clipboard events target the document body when no text field has focus, so listen
    // there and act only while the board itself is focused.
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  }, [addImageFiles, cloneElements, deleteSelection, insertElements]);

  // Leaving the board drops what was in progress.
  useEffect(() => () => window.clearTimeout(saveViewTimer.current), []);

  // UI ------------------------------------------------------------------------------------

  const selectedElements = elements.filter((el) => selection.has(el.id));
  const view = viewRef.current;
  const editingElement = editing ? (editing.draft ?? elements.find((el) => el.id === editing.id) ?? null) : null;

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={() => {
        spaceRef.current = false;
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        const files = [...event.dataTransfer.files].filter((file) => file.type.startsWith("image/"));
        if (files.length === 0) return;
        event.preventDefault();
        void addImageFiles(files, toWorld(event.clientX, event.clientY));
      }}
      className="relative min-h-0 flex-1 overflow-hidden bg-bg outline-none select-none"
      aria-label={t("whiteboard.canvas")}
    >
      <canvas
        ref={canvasRef}
        style={{ cursor, touchAction: "none" }}
        className="absolute inset-0 size-full"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
      />

      {editing && editingElement && (
        <TextEditor
          key={editing.id}
          element={editingElement}
          view={view}
          theme={themeRef.current}
          onDone={finishEditing}
          placeholder={t("whiteboard.typeHere")}
        />
      )}

      <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start gap-2 *:pointer-events-auto">
        {title}
        <div className="pointer-events-none! flex min-w-0 flex-1 justify-center *:pointer-events-auto">
          <Toolbar
            tool={tool}
            onTool={(next) => {
              if (next === "image") fileRef.current?.click();
              else setTool(next);
              containerRef.current?.focus({ preventScroll: true });
            }}
          />
        </div>
        <ExportButton onExport={() => void exportPng()} />
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp"
        multiple
        hidden
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (files.length > 0) void addImageFiles(files);
        }}
      />

      {(selectedElements.length > 0 || CREATION_TOOLS.has(tool)) && (
        <StylePanel
          style={style}
          elements={selectedElements}
          tool={tool}
          onStyle={changeStyle}
          onHeads={setHeads}
          onReorder={reorder}
          onDuplicate={duplicateSelection}
          onDelete={deleteSelection}
        />
      )}

      <ZoomControls
        zoom={zoom}
        onZoom={(factor) =>
          zoomAt(viewRef.current.zoom * factor, {
            x: sizeRef.current.width / 2,
            y: sizeRef.current.height / 2,
          })
        }
        onReset={() =>
          zoomAt(1, {
            x: sizeRef.current.width / 2,
            y: sizeRef.current.height / 2,
          })
        }
        onFit={fitContent}
        onUndo={() => undoIn([scope], "undo")}
        onRedo={() => undoIn([scope], "redo")}
      />

      {elements.length === 0 && !editing && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <p className="max-w-xs text-center text-[13px] text-faint">{t("whiteboard.emptyHint")}</p>
        </div>
      )}

      {notice && (
        <div
          data-board-ui
          className="absolute bottom-16 left-1/2 -translate-x-1/2 rounded-control border border-line bg-panel px-3 py-2 text-[13px] text-fg shadow-card"
        >
          {notice}
        </div>
      )}
    </div>
  );
}

/** Elements copied from a board, or null when `text` is something else. */
function parseClipboard(text: string): NewWhiteboardElement[] | null {
  try {
    const parsed = JSON.parse(text) as {
      type?: unknown;
      elements?: unknown;
    } | null;
    return parsed?.type === CLIPBOARD_TYPE && Array.isArray(parsed.elements) ? (parsed.elements as NewWhiteboardElement[]) : null;
  } catch {
    return null;
  }
}

const TOOL_KEYS: Record<string, Tool | undefined> = {
  v: "select",
  "1": "select",
  h: "hand",
  s: "sticky",
  t: "text",
  r: "rect",
  o: "ellipse",
  d: "diamond",
  a: "arrow",
  l: "line",
  p: "draw",
  e: "eraser",
  f: "frame",
  i: "image",
};

const CREATION_TOOLS = new Set<Tool>(["sticky", "text", "rect", "ellipse", "diamond", "arrow", "line", "draw"]);

function handlesFor(el: WhiteboardElement): Handle[] {
  // Text and images keep their proportions, so only corners resize them.
  if (el.type === "text" || el.type === "image") return CORNERS;
  return ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
}

function handlePoint(b: Box, handle: Handle): Vec {
  const [dx, dy] = HANDLE_DIRS[handle];
  return { x: b.x + ((dx + 1) / 2) * b.w, y: b.y + ((dy + 1) / 2) * b.h };
}

/** Selected ids plus everything fully inside selected frames, which moves with them. */
function withFrameContents(ids: string[], elements: WhiteboardElement[]): string[] {
  const byId = new Map(elements.map((el) => [el.id, el]));
  const result = new Set(ids);
  for (const id of ids) {
    const frame = byId.get(id);
    if (frame?.type !== "frame") continue;
    const box = normalizeBox(frame);
    for (const el of elements) if (el.type !== "frame" && boxContains(box, elementBounds(el, byId))) result.add(el.id);
  }
  return [...result];
}

/**
 * Field changes that move `ids` by (dx, dy). A moving connector lets go of elements that
 * stay behind, at its moved position.
 */
function movePatches(elements: WhiteboardElement[], ids: string[], dx: number, dy: number): Map<string, Partial<WhiteboardElement>> {
  const moving = new Set(ids);
  const byId = new Map(elements.map((el) => [el.id, el]));
  const patches = new Map<string, Partial<WhiteboardElement>>();
  for (const id of ids) {
    const el = byId.get(id);
    if (!el) continue;
    if (isConnector(el)) {
      const keepStart = !!el.startId && moving.has(el.startId);
      const keepEnd = !!el.endId && moving.has(el.endId);
      const ends = connectorEnds(el, byId);
      patches.set(id, {
        ...connectorPoints({ x: ends.start.x + dx, y: ends.start.y + dy }, { x: ends.end.x + dx, y: ends.end.y + dy }),
        ...(el.startId && !keepStart ? { startId: undefined } : {}),
        ...(el.endId && !keepEnd ? { endId: undefined } : {}),
      });
    } else {
      patches.set(id, { x: el.x + dx, y: el.y + dy });
    }
  }
  return patches;
}

function resizePatch(el: WhiteboardElement, box: Box, handle: Handle, p: Vec, shift: boolean, theme: BoardTheme): Partial<WhiteboardElement> {
  const [dirX, dirY] = HANDLE_DIRS[handle];
  let left = dirX === -1 ? p.x : box.x;
  let right = dirX === 1 ? p.x : box.x + box.w;
  let top = dirY === -1 ? p.y : box.y;
  let bottom = dirY === 1 ? p.y : box.y + box.h;
  const keepRatio = (shift || el.type === "image" || el.type === "text") && dirX !== 0 && dirY !== 0 && box.w > 0 && box.h > 0;
  if (keepRatio) {
    const scale = Math.max(Math.abs(right - left) / box.w, Math.abs(bottom - top) / box.h);
    const w = box.w * scale;
    const h = box.h * scale;
    if (dirX === -1) left = right - w;
    else right = left + w;
    if (dirY === -1) top = bottom - h;
    else bottom = top + h;
  }
  const next = normalizeBox({
    x: left,
    y: top,
    w: right - left,
    h: bottom - top,
  });
  next.w = Math.max(next.w, 8);
  next.h = Math.max(next.h, 8);

  if (el.type === "text") {
    const fontSize = Math.max(6, Math.round(el.fontSize * (next.h / Math.max(box.h, 1)) * 10) / 10);
    const size = measureText(el.text, fontSize, theme);
    return {
      fontSize,
      ...size,
      x: dirX === -1 ? box.x + box.w - size.w : box.x,
      y: dirY === -1 ? box.y + box.h - size.h : box.y,
    };
  }
  if (el.type === "draw") {
    const sx = box.w > 0 ? next.w / box.w : 1;
    const sy = box.h > 0 ? next.h / box.h : 1;
    return {
      x: next.x,
      y: next.y,
      points: el.points.map(([px, py]) => [(el.x + px - box.x) * sx, (el.y + py - box.y) * sy] as [number, number]),
    };
  }
  return next;
}

/** Text area over an element while its text is edited, matched to how the board draws it. */
function TextEditor({
  element,
  view,
  theme,
  onDone,
  placeholder,
}: {
  element: WhiteboardElement;
  view: Viewport;
  theme: BoardTheme;
  onDone: (text: string) => void;
  placeholder: string;
}) {
  const [value, setValue] = useState(element.text);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone(ref.current?.value ?? value);
  };

  useEffect(() => {
    const area = ref.current;
    if (!area) return;
    area.focus({ preventScroll: true });
    area.select();
  }, []);

  const z = view.zoom;
  const b = normalizeBox(element);
  const fontSize = element.fontSize * z;
  const base: CSSProperties = {
    position: "absolute",
    font: fontFor(fontSize, theme),
    lineHeight: LINE_HEIGHT,
    padding: 0,
    margin: 0,
    border: "none",
    outline: "none",
    background: "transparent",
    resize: "none",
    overflow: "hidden",
    color: strokeColor(element.color, theme),
  };
  let style: CSSProperties;
  if (element.type === "sticky") {
    style = {
      ...base,
      left: (b.x + STICKY_PADDING) * z + view.x,
      top: (b.y + STICKY_PADDING) * z + view.y,
      width: (b.w - STICKY_PADDING * 2) * z,
      height: (b.h - STICKY_PADDING * 2) * z,
      color: "#1f2330",
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
    };
  } else if (element.type === "text") {
    const size = measureText(value || " ", element.fontSize, theme);
    style = {
      ...base,
      left: b.x * z + view.x,
      top: b.y * z + view.y,
      width: size.w * z + fontSize,
      height: size.h * z,
      whiteSpace: "pre",
    };
  } else if (element.type === "frame") {
    style = {
      ...base,
      font: fontFor(13 * z, theme, 500),
      color: theme.muted,
      left: (b.x + 2) * z + view.x,
      top: (b.y - FRAME_LABEL_HEIGHT) * z + view.y,
      width: Math.max(b.w, 160) * z,
      height: FRAME_LABEL_HEIGHT * z,
      lineHeight: `${FRAME_LABEL_HEIGHT * z}px`,
      whiteSpace: "nowrap",
    };
  } else {
    const inset = element.type === "rect" ? SHAPE_PADDING : Math.max(SHAPE_PADDING, b.w * 0.15);
    const width = Math.max(b.w - inset * 2, element.fontSize);
    const lines = wrapText(value || " ", fontFor(element.fontSize, theme), width);
    const height = lines.length * element.fontSize * LINE_HEIGHT;
    style = {
      ...base,
      left: (b.x + (b.w - width) / 2) * z + view.x,
      top: (b.y + (b.h - height) / 2) * z + view.y,
      width: width * z,
      height: height * z,
      textAlign: "center",
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
    };
  }

  return (
    <textarea
      ref={ref}
      value={value}
      spellCheck={false}
      placeholder={placeholder}
      onChange={(event) => setValue(event.target.value)}
      onBlur={finish}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey || element.type === "frame"))) {
          event.preventDefault();
          finish();
        }
      }}
      style={style}
      className="z-10 placeholder:text-faint/70"
    />
  );
}

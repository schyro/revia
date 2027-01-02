import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import * as Y from "yjs";
import type YProvider from "y-partyserver/provider";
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
  sidePoint,
  sideToward,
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
  unionBoxes,
} from "@revia/core";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { undoable, undoIn, whiteboardScope } from "../../lib/undo";
import { saveExport } from "../../lib/transfer/save";
import { translate, useTranslation, type MessageKey } from "../../lib/i18n";
import { showError, showToast } from "../../lib/toast";
import { ArrowDownToLine, ArrowUpToLine, BoxSelect, Circle, Copy, Diamond, Frame, Image as ImageIcon, ImagePlus, Lock, LockOpen, Maximize, Square, StickyNote, Trash2, Type } from "lucide-react";
import { syncTarget, waitForSync } from "../../lib/docs";
import { useSession } from "../../lib/session";
import { actionById, toolActionId } from "../../lib/actions";
import { copyImage, ImageCache, importImage, renderPng, storeImage, type ImageHome } from "./assets";
import { LiveCursors, type LiveCursorsApi } from "./LiveCursors";
import {
  checkboxAt,
  contentBounds,
  drawElements,
  drawGrid,
  drawLinkBadge,
  fontFor,
  layoutText,
  LINE_HEIGHT,
  LINK_BADGE_RADIUS,
  linkBadgeCenter,
  measureText,
  readTheme,
  STICKY_PADDING,
  textAlignOf,
  textColorOf,
  textFont,
  type BoardTheme,
  type Viewport,
} from "./render";
import { nextPrefix, prefixLength, renumber, setList, toggleCheck, type ListKind } from "./lists";
import {
  ContextToolbar,
  ExportButton,
  hasStyledText,
  normalizeLink,
  Toolbar,
  ZoomControls,
  type BoardStyle,
  type StyleChange,
  type Tool,
} from "./Controls";
import { MenuItem, Popover, type PopoverHandle } from "../ui/Popover";

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const HANDLE_PX = 8;
const HIT_PX = 6;
const STICKY_SIZE = 200;
const DEFAULT_SHAPE = { w: 160, h: 100 };
const DEFAULT_FRAME = { w: 640, h: 400 };
const CLIPBOARD_TYPE = "revia/whiteboard";
/** How long an empty board waits for the relay before it presents itself as empty. */
const OFFLINE_WAIT_MS = 4000;

const DEFAULT_STYLE: BoardStyle = {
  color: "default",
  stickyColor: "yellow",
  fill: "none",
  strokeWidth: 2,
  strokeStyle: "solid",
  fontSize: 20,
  fontFamily: "sans",
};

/** Connection dots sit this far outside the selection box, in screen pixels. */
const DOT_GAP = 22;
const DOT_RADIUS = 5;
/** Gap between an element and the copy a connection dot click adds. */
const COPY_GAP = 80;
/** Elements a connection dot can copy when its arrow is dropped on empty board. */
const COPYABLE = new Set(["sticky", "text", "rect", "ellipse", "diamond"]);

type Side = "n" | "e" | "s" | "w";
const SIDE_DIRS: Record<Side, [number, number]> = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };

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
  /** `menu`: started by the right button, which opens the context menu unless it moved. */
  | { kind: "pan"; last: Vec; menu?: { start: Vec; moved: boolean } }
  | { kind: "link"; fromId: string; side: Side; start: Vec; moved: boolean }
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
      startSide: Side | undefined;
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

/** `text` is the element's text when editing began. */
type Editing = { id: string; text: string; draft: WhiteboardElement | null };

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
    fontFamily: "sans",
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    highlight: "none",
    link: "",
    locked: false,
    ...fields,
  } as WhiteboardElement;
}

const hasText = (el: WhiteboardElement) => hasStyledText(el.type) || el.type === "frame";

/** Opens a link from a board in the system browser; only web and mail links. */
function openLink(url: string) {
  const safe = normalizeLink(url);
  if (!safe) return;
  if (isTauri())
    void invoke("plugin:opener|open_url", { url: safe }).catch((error: unknown) => {
      console.error("Could not open the link", error);
      showError(translate("toast.openLinkFailed"));
    });
  else window.open(safe, "_blank", "noopener,noreferrer");
}

/** The side of an element nearest to a point on or around it; a connector end dropped there stays on it. */
const sideAt = (el: WhiteboardElement, p: Vec): Side => sideToward(normalizeBox(el), p);

/** Elements a connection dot is offered on. */
const canConnectFrom = (el: WhiteboardElement) => !el.locked && (hasStyledText(el.type) || el.type === "image");

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || !!target.closest("input, textarea, select"));
}

export function Whiteboard({ page, doc, provider, title }: { page: PageMeta; doc: Y.Doc; provider: YProvider | null; title?: ReactNode }) {
  const t = useTranslation();
  const pageId = page.id;
  const activeRepoId = useSession((s) => s.activeRepoId);
  const target = syncTarget();
  const imageHome: ImageHome = activeRepoId === null ? "local" : target;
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
  const barRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<PopoverHandle>(null);
  const editorRef = useRef<EditorApi>(null);
  /** Text in the open editor, ahead of the doc, so the selection box can follow it. */
  const liveTextRef = useRef<string | null>(null);
  const imageAtRef = useRef<Vec | null>(null);
  const [menu, setMenu] = useState<{ at: Vec; id: string | null } | null>(null);
  const fitContentRef = useRef(() => {});
  const cursorsRef = useRef<LiveCursorsApi>(null);
  /** Last mouse position over the board, so panning under a resting mouse moves its shared pointer. */
  const clientRef = useRef<Vec | null>(null);
  /** Whether an empty board may still turn out to have content on the relay. */
  const [checking, setChecking] = useState(() => elements.length === 0 && !!provider && !provider.synced);
  /** Set until the content arrives on a board opened for the first time, which then shows all of it. */
  const fitOnArrival = useRef(checking && !hadSavedView.current);

  const scope = whiteboardScope(pageId);
  const commit = useCallback(
    <T,>(fn: () => T) => {
      fitOnArrival.current = false;
      return undoable(scope, [doc], fn);
    },
    [scope, doc],
  );

  const setTool = useCallback((next: Tool) => {
    toolRef.current = next;
    setToolState(next);
  }, []);

  const setSelection = useCallback((next: ReadonlySet<string>) => {
    selectionRef.current = next;
    setSelectionState(next);
  }, []);

  // Rendering -----------------------------------------------------------------------------

  /** Bounds as shown: a free text being edited is sized to its live text (or the placeholder). */
  const shownBounds = (el: WhiteboardElement, byId: ReadonlyMap<string, WhiteboardElement>): Box => {
    const live = liveTextRef.current;
    if (el.type !== "text" || el.id !== editingRef.current?.id || live === null) return elementBounds(el, byId);
    const size = measureText({ ...el, text: live || t("whiteboard.typeHere") }, themeRef.current);
    return { x: el.x, y: el.y, ...size };
  };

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

  const images = useMemo(() => new ImageCache(() => requestDraw(), imageHome), [imageHome]);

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
    const editingId = editingRef.current?.id;
    // The element being written is framed like a selected one, new or not.
    for (const el of list) {
      if (isConnector(el) || !(selectionRef.current.has(el.id) || el.id === editingId)) continue;
      const b = toScreen(shownBounds(el, byId));
      ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
    }
    for (const el of list) {
      if (!el.link || el.id === editingRef.current?.id) continue;
      const c = linkBadgeCenter(el, byId);
      drawLinkBadge(ctx, { x: c.x * view.zoom + view.x, y: c.y * view.zoom + view.y }, theme);
    }
    ctx.strokeStyle = theme.accent;
    ctx.fillStyle = theme.panel;
    ctx.lineWidth = 1;
    // Handles only work with the select tool; with another one a press there draws.
    if (selected.length === 1 && toolRef.current === "select" && !gestureRef.current && !selected[0]!.locked) {
      const el = selected[0]!;
      if (!editingRef.current && canConnectFrom(el)) {
        const b = toScreen(elementBounds(el, byId));
        ctx.save();
        ctx.fillStyle = theme.accent;
        for (const side of Object.keys(SIDE_DIRS) as Side[]) {
          const p = dotPoint(b, side);
          ctx.beginPath();
          ctx.arc(p.x, p.y, DOT_RADIUS, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      if (isConnector(el)) {
        const { start, end } = connectorEnds(el, byId);
        for (const p of [start, end]) {
          ctx.beginPath();
          ctx.arc(p.x * view.zoom + view.x, p.y * view.zoom + view.y, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else if (!editingRef.current) {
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
    placeToolbar(list, byId, toScreen, width, height);
    cursorsRef.current?.place();
  }, [displayed, images, t]);

  /** Floats the formatting toolbar above what it formats (below it near the top edge). */
  const placeToolbar = (list: WhiteboardElement[], byId: ReadonlyMap<string, WhiteboardElement>, toScreen: (b: Box) => Box, width: number, height: number) => {
    const bar = barRef.current;
    if (!bar) return;
    const editingId = editingRef.current?.id;
    const targets = list.filter((el) => selectionRef.current.has(el.id) || el.id === editingId);
    const gesture = gestureRef.current;
    if (targets.length === 0 || (gesture && gesture.kind !== "pan")) {
      bar.style.visibility = "hidden";
      return;
    }
    const b = toScreen(unionBoxes(targets.map((el) => shownBounds(el, byId)))!);
    const w = bar.offsetWidth;
    const h = bar.offsetHeight;
    const gap = DOT_GAP + 18;
    let top = b.y - gap - h;
    if (top < 64) top = b.y + b.h + gap;
    if (top + h > height - 8) top = Math.max(64, b.y - gap - h);
    const left = Math.min(Math.max(8, b.x + b.w / 2 - w / 2), Math.max(8, width - w - 8));
    bar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    bar.style.visibility = "visible";
  };

  const requestDraw = useCallback(() => {
    if (!frameRef.current) frameRef.current = requestAnimationFrame(draw);
  }, [draw]);

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  useEffect(() => () => images.dispose(), [images]);

  useEffect(() => {
    if (!checking || !provider) return;
    let active = true;
    void waitForSync(provider, OFFLINE_WAIT_MS).then(() => active && setChecking(false));
    return () => {
      active = false;
    };
  }, [checking, provider]);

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
      // A teammate deleted the element being written: its text area goes away with it.
      const current = editingRef.current;
      if (current && !current.draft && !ids.has(current.id)) {
        editingRef.current = null;
        liveTextRef.current = null;
        setEditing(null);
      }
      if (fitOnArrival.current && next.length > 0 && sizeRef.current.width > 0) {
        fitOnArrival.current = false;
        fitContentRef.current();
      }
      requestDraw();
    };
    sync();
    return observeElements(doc, sync);
  }, [doc, images, requestDraw, setSelection]);

  useEffect(() => requestDraw(), [selection, editing, tool, requestDraw]);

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

  /** Shares where this window's mouse is on the board. */
  const sharePointer = useCallback(() => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const client = clientRef.current;
    const view = viewRef.current;
    cursorsRef.current?.move(
      client && rect ? { x: (client.x - rect.left - view.x) / view.zoom, y: (client.y - rect.top - view.y) / view.zoom } : null,
    );
  }, []);

  const setView = useCallback(
    (next: Viewport) => {
      viewRef.current = next;
      setZoom(next.zoom);
      requestDraw();
      sharePointer();
      window.clearTimeout(saveViewTimer.current);
      saveViewTimer.current = window.setTimeout(() => localStorage.setItem(viewKey(pageId), JSON.stringify(viewRef.current)), 300);
    },
    [pageId, requestDraw, sharePointer],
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
  fitContentRef.current = fitContent;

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
        // Not saved as this board's view, so the content can still be fitted when it arrives.
        else if (fitOnArrival.current) viewRef.current = { x: width / 2, y: height / 2, zoom: 1 };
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
    (clientX: number, clientY: number): { id: string; handle: Handle | "start" | "end" | Side; dot?: boolean } | null => {
      if (selectionRef.current.size !== 1) return null;
      const [id] = selectionRef.current;
      const list = displayed();
      const byId = new Map(list.map((el) => [el.id, el]));
      const el = byId.get(id!);
      if (!el || el.locked) return null;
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
      if (toolRef.current === "select" && canConnectFrom(el)) {
        for (const side of Object.keys(SIDE_DIRS) as Side[]) {
          const p = dotPoint(screen, side);
          if (Math.hypot(p.x - sx, p.y - sy) <= DOT_RADIUS + 4) return { id: el.id, handle: side, dot: true };
        }
      }
      for (const handle of handlesFor(el)) if (near(handlePoint(screen, handle))) return { id: el.id, handle };
      return null;
    },
    [displayed],
  );

  /** The element whose link badge is under the pointer. */
  const linkAt = useCallback(
    (clientX: number, clientY: number): WhiteboardElement | null => {
      const rect = canvasRef.current!.getBoundingClientRect();
      const view = viewRef.current;
      const list = displayed();
      const byId = new Map(list.map((el) => [el.id, el]));
      for (let i = list.length - 1; i >= 0; i--) {
        const el = list[i]!;
        if (!el.link) continue;
        const c = linkBadgeCenter(el, byId);
        const dx = c.x * view.zoom + view.x - (clientX - rect.left);
        const dy = c.y * view.zoom + view.y - (clientY - rect.top);
        if (Math.hypot(dx, dy) <= LINK_BADGE_RADIUS + 2) return el;
      }
      return null;
    },
    [displayed],
  );

  // Editing text --------------------------------------------------------------------------

  const startEditing = useCallback(
    (el: WhiteboardElement, draft = false) => {
      if (!hasText(el) || el.locked) return;
      setSelection(draft ? new Set() : new Set([el.id]));
      setEditing({ id: el.id, text: el.text, draft: draft ? el : null });
    },
    [setSelection],
  );

  const onEditorInput = useCallback(
    (text: string) => {
      liveTextRef.current = text;
      requestDraw();
    },
    [requestDraw],
  );

  const finishEditing = useCallback(
    (text: string) => {
      const current = editingRef.current;
      if (!current) return;
      editingRef.current = null;
      liveTextRef.current = null;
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
      const size = el.type === "text" ? measureText({ ...el, text }, themeRef.current) : null;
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
      // Untouched text is not written back: a teammate may have changed it meanwhile.
      if (text !== current.text && text !== el.text) commit(() => updateElements(doc, [{ id: el.id, text, ...(size ?? {}) }]));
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
    const ids = elementsRef.current.filter((el) => selectionRef.current.has(el.id) && !el.locked).map((el) => el.id);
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
        locked: false,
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

  /**
   * Applies `patch` to the selection, or to the new element being written when nothing is
   * selected. Locked elements only take changes to `locked`.
   */
  const patchSelection = useCallback(
    (patch: (el: WhiteboardElement) => Partial<WhiteboardElement> | null) => {
      const theme = themeRef.current;
      const fitted = (el: WhiteboardElement, change: Partial<WhiteboardElement>) => {
        const next = { ...el, ...change } as WhiteboardElement;
        // Free text keeps its box fitted to its text.
        return el.type === "text" ? { ...change, ...measureText(next, theme) } : change;
      };
      const draft = editingRef.current?.draft;
      if (selectionRef.current.size === 0 && draft) {
        const change = patch(draft);
        if (!change) return;
        const next: Editing = { id: draft.id, text: draft.text, draft: { ...draft, ...fitted(draft, change) } as WhiteboardElement };
        editingRef.current = next;
        setEditing(next);
        return;
      }
      const patches: WhiteboardPatch[] = [];
      for (const el of elementsRef.current) {
        if (!selectionRef.current.has(el.id)) continue;
        const change = patch(el);
        if (!change || (el.locked && !("locked" in change && Object.keys(change).length === 1))) continue;
        patches.push({ id: el.id, ...fitted(el, change) });
      }
      if (patches.length > 0) commit(() => updateElements(doc, patches));
    },
    [commit, doc],
  );

  const applyStyle = useCallback(
    (change: StyleChange) => {
      setStyle((current) => {
        const next = { ...current };
        if (change.color !== undefined) next.color = change.color;
        if (change.stickyColor !== undefined) next.stickyColor = change.stickyColor;
        if (change.fill !== undefined) next.fill = change.fill;
        if (change.strokeWidth !== undefined) next.strokeWidth = change.strokeWidth;
        if (change.strokeStyle !== undefined) next.strokeStyle = change.strokeStyle;
        if (change.fontSize !== undefined) next.fontSize = change.fontSize;
        if (change.fontFamily !== undefined) next.fontFamily = change.fontFamily;
        return next;
      });
      // Lists change the text, which the open editor owns until it is done.
      if (change.list !== undefined && editorRef.current) {
        editorRef.current.setList(change.list);
        return;
      }
      patchSelection((el) => {
        const patch: Partial<WhiteboardElement> = {};
        const shape = el.type === "rect" || el.type === "ellipse" || el.type === "diamond";
        const stroked = shape || isConnector(el) || el.type === "draw";
        const texted = hasStyledText(el.type);
        if (change.stickyColor !== undefined && el.type === "sticky") patch.color = change.stickyColor;
        if (change.color !== undefined && el.type !== "sticky" && el.type !== "image" && el.type !== "frame") patch.color = change.color;
        if (change.fill !== undefined && shape) patch.fill = change.fill;
        if (change.strokeWidth !== undefined && stroked) patch.strokeWidth = change.strokeWidth;
        if (change.strokeStyle !== undefined && stroked) patch.strokeStyle = change.strokeStyle;
        if (texted) {
          for (const key of ["fontSize", "fontFamily", "bold", "italic", "underline", "strike", "align", "highlight"] as const) {
            if (change[key] !== undefined) Object.assign(patch, { [key]: change[key] });
          }
          if (change.textColor !== undefined) {
            if (el.type === "text") patch.color = change.textColor;
            else patch.textColor = change.textColor;
          }
          if (change.list !== undefined) patch.text = setList(el.text, change.list);
        }
        if (isConnector(el)) {
          if (change.startHead !== undefined) patch.startHead = change.startHead;
          if (change.endHead !== undefined) patch.endHead = change.endHead;
        }
        if (change.link !== undefined) patch.link = change.link;
        if (change.locked !== undefined) patch.locked = change.locked;
        return Object.keys(patch).length > 0 ? patch : null;
      });
    },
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
          const image = await storeImage(file, imageHome);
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
    [imageHome, insertElements, setTool, t],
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
      if (await saveExport({ fileName: `${name}.png`, mime: "image/png", data })) showToast({ message: t("toast.exported") });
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
    let current = toolRef.current;
    const client = { x: event.clientX, y: event.clientY };
    // The middle button pans; so does the right one, which opens the menu when it does not move.
    if (event.button === 1 || event.button === 2 || (event.button === 0 && (current === "hand" || spaceRef.current))) {
      event.currentTarget.setPointerCapture(event.pointerId);
      gestureRef.current = { kind: "pan", last: client, ...(event.button === 2 ? { menu: { start: client, moved: false } } : {}) };
      if (event.button !== 2) setCursor("grabbing");
      return;
    }
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const s = styleRef.current;

    // Tools stay on until an element is pressed. These two place on press, also on top of
    // other elements, so only one of their own kind counts.
    if ((current === "sticky" || current === "text") && elementAt(p)?.type === current) {
      setTool("select");
      current = "select";
    }

    if (current === "select") {
      const linked = linkAt(event.clientX, event.clientY);
      if (linked) {
        openLink(linked.link);
        return;
      }
    }

    switch (current) {
      case "select": {
        const handle = handleAt(event.clientX, event.clientY);
        if (handle?.dot) {
          gestureRef.current = { kind: "link", fromId: handle.id, side: handle.handle as Side, start: client, moved: false };
          requestDraw();
          return;
        }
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
              handle: handle.handle as Handle,
              original: el,
              box: elementBounds(el, new Map(elementsRef.current.map((e) => [e.id, e]))),
            };
          requestDraw();
          return;
        }
        const hit = elementAt(p);
        if (hit) {
          // A press on a checklist box toggles it instead of starting a drag.
          if (!event.shiftKey && !hit.locked && hasStyledText(hit.type)) {
            const line = checkboxAt(hit, themeRef.current, p.x, p.y);
            if (line !== null) {
              setSelection(new Set([hit.id]));
              commit(() => updateElements(doc, [{ id: hit.id, text: toggleCheck(hit.text, line) }]));
              return;
            }
          }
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
          // Locked elements stay where they are.
          const ids = withFrameContents([...next], elementsRef.current).filter((id) => !elementsRef.current.find((el) => el.id === id)?.locked);
          if (ids.length > 0) gestureRef.current = { kind: "move", origin: p, ids, moved: false };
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
          fontFamily: s.fontFamily,
        });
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
          fontFamily: s.fontFamily,
        });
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
          startSide: target ? sideAt(target, p) : undefined,
        };
        return;
      }
      case "draw":
        gestureRef.current = { kind: "draw", points: [p] };
        return;
      case "eraser": {
        gestureRef.current = { kind: "erase" };
        const hit = elementAt(p, (el) => !el.locked);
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
        if (gesture.menu && !gesture.menu.moved) {
          if (Math.hypot(event.clientX - gesture.menu.start.x, event.clientY - gesture.menu.start.y) < 4) return;
          gesture.menu.moved = true;
          setCursor("grabbing");
        }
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
              // An end stays on the side of the element it was dropped nearest to.
              [gesture.which === "start" ? "startSide" : "endSide"]: target ? sideAt(target, p) : undefined,
            },
          ],
        ]);
        preview.bindTarget = target?.id ?? null;
        requestDraw();
        return;
      }
      case "link": {
        if (!gesture.moved && Math.hypot(event.clientX - gesture.start.x, event.clientY - gesture.start.y) < 4) return;
        gesture.moved = true;
        const from = elementsRef.current.find((el) => el.id === gesture.fromId);
        if (!from) return;
        const target = bindTargetAt(p, from.id);
        const box = normalizeBox(from);
        preview.draft = draftElement({
          type: "arrow",
          ...connectorPoints({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, p),
          startId: from.id,
          startSide: gesture.side,
          endId: target?.id,
          endSide: target ? sideAt(target, p) : undefined,
          color: s.color,
          strokeWidth: s.strokeWidth,
          strokeStyle: s.strokeStyle,
        });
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
          startSide: gesture.startSide,
          endId,
          endSide: endId ? sideAt(target!, p) : undefined,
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
        const hit = elementAt(p, (el) => !el.locked);
        if (hit && !preview.faded.has(hit.id)) {
          preview.faded.add(hit.id);
          requestDraw();
        }
        return;
      }
    }
  };

  /** Ends drawing when a click landed on an element: selects it and returns to the select tool. */
  const selectClicked = (at: Vec): boolean => {
    // The middle of an unfilled shape counts too, or repeated clicks would pile up shapes.
    const inside = (el: WhiteboardElement) => {
      const b = normalizeBox(el);
      return (el.type === "rect" || el.type === "ellipse" || el.type === "diamond") && at.x >= b.x && at.x <= b.x + b.w && at.y >= b.y && at.y <= b.y + b.h;
    };
    const hit = elementAt(at) ?? displayed().filter(inside).pop();
    if (!hit) return false;
    setSelection(new Set([hit.id]));
    setTool("select");
    return true;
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
        if (gesture.menu && !gesture.menu.moved) openMenu(event.clientX, event.clientY);
        break;
      case "link":
        finishLink(gesture, toWorld(event.clientX, event.clientY));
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
          if (selectClicked(gesture.origin)) break;
          // A click on an empty spot places an element of the default size.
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
        break;
      }
      case "connect": {
        const draft = preview.draft;
        const [dx, dy] = draft?.points[1] ?? [0, 0];
        if (!draft || Math.hypot(dx, dy) * viewRef.current.zoom < 6) {
          selectClicked(gesture.origin);
          break;
        }
        const { id: _id, rank: _rank, ...rest } = draft;
        insertElements([rest]);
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
        handle.dot
          ? "crosshair"
          : h === "start" || h === "end"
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
    if (linkAt(clientX, clientY)) return setCursor("pointer");
    const hit = elementAt(p);
    // A connector attached at both ends cannot be dragged off its elements.
    const pinned = hit && isConnector(hit) && !!hit.startId && !!hit.endId;
    setCursor(hit ? (hit.locked || pinned ? "default" : "move") : "default");
  };

  /** Ends a drag from a connection dot: an arrow to what it was dropped on, or to a new copy. */
  const finishLink = (gesture: Extract<Gesture, { kind: "link" }>, p: Vec) => {
    const from = elementsRef.current.find((el) => el.id === gesture.fromId);
    if (!from) return;
    const s = styleRef.current;
    const box = normalizeBox(from);
    const arrow = { type: "arrow" as const, color: s.color, strokeWidth: s.strokeWidth, strokeStyle: s.strokeStyle };
    const target = gesture.moved ? bindTargetAt(p, from.id) : null;
    if (target) {
      const tb = normalizeBox(target);
      const [id] = commit(() =>
        addElements(doc, [{ ...arrow, ...connectorPoints({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, { x: tb.x + tb.w / 2, y: tb.y + tb.h / 2 }), startId: from.id, startSide: gesture.side, endId: target.id, endSide: sideAt(target, p) }]),
      );
      setSelection(new Set([id!]));
      return;
    }
    if (!COPYABLE.has(from.type)) {
      if (!gesture.moved) return;
      const [id] = commit(() => addElements(doc, [{ ...arrow, ...connectorPoints({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, p), startId: from.id, startSide: gesture.side }]));
      setSelection(new Set([id!]));
      return;
    }
    // A click puts the copy next to the element on the dot's side; a drag puts it where it was dropped.
    const [dx, dy] = SIDE_DIRS[gesture.side];
    const center = gesture.moved ? p : { x: box.x + box.w / 2 + dx * (box.w + COPY_GAP), y: box.y + box.h / 2 + dy * (box.h + COPY_GAP) };
    const { id: _id, rank: _rank, text: _text, link: _link, locked: _locked, ...fields } = from;
    const copyId = crypto.randomUUID();
    const copyBox = { x: center.x - box.w / 2, y: center.y - box.h / 2, w: box.w, h: box.h };
    // The copy is entered on the side facing the dot the arrow left from.
    const copySide = sideToward(copyBox, sidePoint(box, gesture.side));
    commit(() =>
      addElements(doc, [
        { ...fields, id: copyId, text: "", x: center.x - box.w / 2, y: center.y - box.h / 2, w: box.w, h: box.h },
        { ...arrow, ...connectorPoints({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, center), startId: from.id, startSide: gesture.side, endId: copyId, endSide: copySide },
      ]),
    );
    const copy = elementsRef.current.find((el) => el.id === copyId);
    if (copy) startEditing(copy);
  };

  /** Right-click menu at a screen point: for the element there, or for adding to the board. */
  const openMenu = (clientX: number, clientY: number) => {
    const at = toWorld(clientX, clientY);
    const hit = elementAt(at);
    if (hit && !selectionRef.current.has(hit.id)) setSelection(new Set([hit.id]));
    setMenu({ at, id: hit?.id ?? null });
    menuRef.current?.openAt(clientX, clientY);
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    if (editingRef.current) return;
    const p = toWorld(event.clientX, event.clientY);
    const hit = elementAt(p);
    if (hit?.locked) return;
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
          fontFamily: s.fontFamily,
        }),
        true,
      );
    }
  };

  // Wheel: zoom at the pointer; Shift+wheel pans sideways. Ctrl+wheel is also a trackpad pinch.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onWheel = (event: WheelEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("[data-board-ui]")) return;
      event.preventDefault();
      const rect = container.getBoundingClientRect();
      const view = viewRef.current;
      // Wheel deltas come in pixels, lines or pages.
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      if (event.shiftKey && !event.ctrlKey && !event.metaKey) {
        const dx = (event.deltaX || event.deltaY) * unit;
        setView({ ...view, x: view.x - dx });
        return;
      }
      // A pinch sends small deltas; a mouse wheel notch is about 100 pixels.
      const rate = event.ctrlKey || event.metaKey ? 0.01 : 0.0015;
      const step = Math.max(-0.5, Math.min(0.5, event.deltaY * unit * rate));
      zoomAt(view.zoom * Math.exp(-step), { x: event.clientX - rect.left, y: event.clientY - rect.top });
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
    // Also by physical key, like back and forward: layouts such as Turkish type brackets with AltGr.
    const front = event.key === "]" || event.code === "BracketRight";
    if (mod && (front || event.key === "[" || event.code === "BracketLeft")) {
      event.preventDefault();
      reorder(front ? "front" : "back");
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
      const ids = elementsRef.current.filter((el) => selectionRef.current.has(el.id) && !el.locked).map((el) => el.id);
      const patches = movePatches(elementsRef.current, ids, dx, dy);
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
      event.clipboardData.setData("text/plain", JSON.stringify({ type: CLIPBOARD_TYPE, space: activeRepoId, elements: portable }));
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
        const source = parsed.elements.flatMap((raw) => {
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
        const insert = (items: WhiteboardElement[]) => items.length > 0 && insertElements(cloneElements(items, offset, items));
        if (!source.some((el) => el.type === "image")) {
          insert(source);
          return;
        }
        // Images copied on another workspace's board are stored again for this one.
        void Promise.all(
          source.map((el) =>
            el.type !== "image"
              ? el
              : importImage(el.src, parsed.space, imageHome).then(
                  (src) => ({ ...el, src }),
                  (error: unknown) => {
                    console.error("Could not paste an image", error);
                    setNotice(error instanceof Error ? error.message : t("whiteboard.imageFailed"));
                    return null;
                  },
                ),
          ),
        ).then((items) => {
          if (canvasRef.current) insert(items.filter((el) => el !== null));
        });
        return;
      }
      const s = styleRef.current;
      const size = measureText({ text, fontSize: s.fontSize, fontFamily: s.fontFamily, bold: false, italic: false }, themeRef.current);
      insertElements([
        {
          type: "text",
          text,
          x: center.x - size.w / 2,
          y: center.y - size.h / 2,
          ...size,
          color: s.color,
          fontSize: s.fontSize,
          fontFamily: s.fontFamily,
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
  }, [activeRepoId, addImageFiles, cloneElements, deleteSelection, imageHome, insertElements, t]);

  // Leaving the board drops what was in progress.
  useEffect(() => () => window.clearTimeout(saveViewTimer.current), []);

  // UI ------------------------------------------------------------------------------------

  const selectedElements = elements.filter((el) => selection.has(el.id));
  const view = viewRef.current;
  const editingElement = editing ? (editing.draft ?? elements.find((el) => el.id === editing.id) ?? null) : null;
  const toolbarTargets = selectedElements.length > 0 ? selectedElements : editing?.draft ? [editing.draft] : [];
  const menuElement = menu?.id ? (elements.find((el) => el.id === menu.id) ?? null) : null;
  /** The loaded picture of a right-clicked image element. */
  const menuImage = menuElement?.type === "image" ? images.images.get(menuElement.src) : null;

  /** Adds an element of `type` centered on `at`, from the right-click menu. */
  const addFromMenu = (type: Tool, at: Vec) => {
    const s = styleRef.current;
    if (type === "sticky" || type === "text") {
      startEditing(
        draftElement({
          id: crypto.randomUUID(),
          type,
          ...(type === "sticky"
            ? { x: at.x - STICKY_SIZE / 2, y: at.y - STICKY_SIZE / 2, w: STICKY_SIZE, h: STICKY_SIZE, color: s.stickyColor }
            : { x: at.x, y: at.y - (s.fontSize * LINE_HEIGHT) / 2, color: s.color }),
          fontSize: s.fontSize,
          fontFamily: s.fontFamily,
        }),
        true,
      );
      return;
    }
    if (type === "image") {
      imageAtRef.current = at;
      fileRef.current?.click();
      return;
    }
    if (type !== "rect" && type !== "ellipse" && type !== "diamond" && type !== "frame") return;
    const size = type === "frame" ? DEFAULT_FRAME : DEFAULT_SHAPE;
    const fields = draftElement({
      type,
      x: at.x - size.w / 2,
      y: at.y - size.h / 2,
      ...size,
      ...(type === "frame" ? {} : { color: s.color, fill: s.fill, strokeWidth: s.strokeWidth, strokeStyle: s.strokeStyle, fontSize: s.fontSize, fontFamily: s.fontFamily }),
    });
    const { id: _id, rank: _rank, ...rest } = fields;
    insertElements([rest]);
    containerRef.current?.focus({ preventScroll: true });
  };
  const menuAction = (close: () => void, action: () => void) => () => {
    close();
    action();
    if (!editingRef.current) containerRef.current?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onPointerDownCapture={() => {
        fitOnArrival.current = false;
      }}
      onPointerMove={(event) => {
        // Touches have no resting position to show.
        if (event.pointerType === "touch") return;
        clientRef.current = { x: event.clientX, y: event.clientY };
        sharePointer();
      }}
      onPointerLeave={() => {
        clientRef.current = null;
        sharePointer();
      }}
      onBlur={() => {
        spaceRef.current = false;
      }}
      onContextMenu={(event) => {
        // The board has its own menu; text fields keep the system one.
        if (!isTyping(event.target)) event.preventDefault();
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
      // The app's focus ring would outline the whole board; selection shows focus here.
      style={{ outline: "none" }}
      className="relative min-h-0 flex-1 overflow-hidden bg-bg select-none"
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
          apiRef={editorRef}
          element={editingElement}
          view={view}
          theme={themeRef.current}
          onDone={finishEditing}
          onInput={onEditorInput}
          placeholder={t("whiteboard.typeHere")}
        />
      )}

      {provider && <LiveCursors provider={provider} viewRef={viewRef} apiRef={cursorsRef} />}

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
          const at = imageAtRef.current ?? undefined;
          imageAtRef.current = null;
          if (files.length > 0) void addImageFiles(files, at);
        }}
      />

      {toolbarTargets.length > 0 && (
        <ContextToolbar
          elements={toolbarTargets}
          barRef={barRef}
          onChange={applyStyle}
          onReorder={reorder}
          onDuplicate={duplicateSelection}
          onDelete={deleteSelection}
          onOpenLink={openLink}
        />
      )}

      <Popover
        handleRef={menuRef}
        returnFocus={false}
        trigger={(props) => <span {...props} className="pointer-events-none absolute top-0 left-0 size-0" aria-hidden />}
      >
        {(close) =>
          menu && menuElement ? (
            <>
              {hasText(menuElement) && !menuElement.locked && (
                <MenuItem onClick={menuAction(close, () => startEditing(menuElement))}>
                  <Type className="size-4 text-muted" /> {t("whiteboard.editText")}
                </MenuItem>
              )}
              {menuImage && (
                <MenuItem
                  onClick={menuAction(close, () => {
                    copyImage(menuImage).then(
                      () => showToast({ message: t("toast.imageCopied") }),
                      (error: unknown) => {
                        console.error("Could not copy the image to the clipboard", error);
                        showError(t("toast.copyFailed"));
                      },
                    );
                  })}
                >
                  <ImageIcon className="size-4 text-muted" /> {t("whiteboard.copyImage")}
                </MenuItem>
              )}
              <MenuItem onClick={menuAction(close, duplicateSelection)}>
                <Copy className="size-4 text-muted" /> {t("common.duplicate")}
              </MenuItem>
              <MenuItem onClick={menuAction(close, () => reorder("front"))}>
                <ArrowUpToLine className="size-4 text-muted" /> {t("whiteboard.bringToFront")}
              </MenuItem>
              <MenuItem onClick={menuAction(close, () => reorder("back"))}>
                <ArrowDownToLine className="size-4 text-muted" /> {t("whiteboard.sendToBack")}
              </MenuItem>
              <MenuItem onClick={menuAction(close, () => applyStyle({ locked: !menuElement.locked }))}>
                {menuElement.locked ? <LockOpen className="size-4 text-muted" /> : <Lock className="size-4 text-muted" />}{" "}
                {menuElement.locked ? t("whiteboard.unlock") : t("whiteboard.lock")}
              </MenuItem>
              {!menuElement.locked && (
                <MenuItem danger onClick={menuAction(close, deleteSelection)}>
                  <Trash2 className="size-4" /> {t("whiteboard.delete")}
                </MenuItem>
              )}
            </>
          ) : menu ? (
            <>
              {MENU_ADD.map(({ tool: item, Icon, label }) => (
                <MenuItem key={item} onClick={menuAction(close, () => addFromMenu(item, menu.at))}>
                  <Icon className="size-4 text-muted" /> {t(label)}
                </MenuItem>
              ))}
              <div className="my-1 h-px bg-line" />
              <MenuItem onClick={menuAction(close, () => setSelection(new Set(elementsRef.current.map((el) => el.id))))}>
                <BoxSelect className="size-4 text-muted" /> {t("whiteboard.selectAll")}
              </MenuItem>
              <MenuItem onClick={menuAction(close, fitContent)}>
                <Maximize className="size-4 text-muted" /> {t("whiteboard.zoomToFit")}
              </MenuItem>
            </>
          ) : null
        }
      </Popover>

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
          <p className="max-w-xs text-center text-[13px] text-faint">{t(checking ? "common.loading" : "whiteboard.emptyHint")}</p>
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

/**
 * Elements copied from a board and the teamspace they were copied in (null: the device
 * workspace), or null when `text` is something else.
 */
function parseClipboard(text: string): { space: number | null; elements: NewWhiteboardElement[] } | null {
  try {
    const parsed = JSON.parse(text) as {
      type?: unknown;
      space?: unknown;
      elements?: unknown;
    } | null;
    if (parsed?.type !== CLIPBOARD_TYPE || !Array.isArray(parsed.elements)) return null;
    return { space: typeof parsed.space === "number" ? parsed.space : null, elements: parsed.elements as NewWhiteboardElement[] };
  } catch {
    return null;
  }
}

const TOOL_NAMES: Tool[] = ["select", "hand", "sticky", "text", "rect", "ellipse", "diamond", "arrow", "line", "draw", "eraser", "frame", "image"];

/** Pressed key (lower case) to the tool it picks, as listed in the action registry. */
const TOOL_KEYS: Record<string, Tool | undefined> = Object.fromEntries(
  TOOL_NAMES.flatMap((tool) => (actionById(toolActionId(tool)).keys ?? []).map((key) => [key.toLowerCase(), tool])),
);

/** What the right-click menu on an empty spot adds. */
const MENU_ADD: { tool: Tool; Icon: typeof Square; label: MessageKey }[] = [
  { tool: "sticky", Icon: StickyNote, label: "whiteboard.tool.sticky" },
  { tool: "text", Icon: Type, label: "whiteboard.tool.text" },
  { tool: "rect", Icon: Square, label: "whiteboard.tool.rect" },
  { tool: "ellipse", Icon: Circle, label: "whiteboard.tool.ellipse" },
  { tool: "diamond", Icon: Diamond, label: "whiteboard.tool.diamond" },
  { tool: "frame", Icon: Frame, label: "whiteboard.tool.frame" },
  { tool: "image", Icon: ImagePlus, label: "whiteboard.tool.image" },
];

/** A connection dot's position, just outside the middle of a side of the screen box `b`. */
function dotPoint(b: Box, side: Side): Vec {
  const [dx, dy] = SIDE_DIRS[side];
  return { x: b.x + b.w / 2 + dx * (b.w / 2 + DOT_GAP), y: b.y + b.h / 2 + dy * (b.h / 2 + DOT_GAP) };
}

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
 * Field changes that move `ids` by (dx, dy). A connector never lets go of an element by
 * being dragged: its attached ends stay on their elements (moving only with them), and
 * only its free ends move. Attachments change by dragging an end handle.
 */
function movePatches(elements: WhiteboardElement[], ids: string[], dx: number, dy: number): Map<string, Partial<WhiteboardElement>> {
  const byId = new Map(elements.map((el) => [el.id, el]));
  const patches = new Map<string, Partial<WhiteboardElement>>();
  for (const id of ids) {
    const el = byId.get(id);
    if (!el) continue;
    if (isConnector(el)) {
      const ends = connectorEnds(el, byId);
      const shift = (p: Vec, attached: boolean): Vec => (attached ? p : { x: p.x + dx, y: p.y + dy });
      patches.set(id, connectorPoints(shift(ends.start, !!el.startId && byId.has(el.startId)), shift(ends.end, !!el.endId && byId.has(el.endId))));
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
    const size = measureText({ ...el, fontSize }, theme);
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

/** What the board can do to the open text editor. */
type EditorApi = { setList: (kind: ListKind | null) => void };

/** Text area over an element while its text is edited, matched to how the board draws it. */
function TextEditor({
  element,
  view,
  theme,
  onDone,
  onInput,
  placeholder,
  apiRef,
}: {
  element: WhiteboardElement;
  view: Viewport;
  theme: BoardTheme;
  onDone: (text: string) => void;
  /** Called with the text whenever it changes, before it is saved. */
  onInput: (text: string) => void;
  placeholder: string;
  apiRef: Ref<EditorApi>;
}) {
  const [value, setValue] = useState(element.text);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  const caret = useRef<number | null>(null);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone(ref.current?.value ?? value);
  };

  useImperativeHandle(apiRef, () => ({ setList: (kind) => setValue((current) => setList(current, kind)) }), []);

  useEffect(() => {
    const area = ref.current;
    if (!area) return;
    area.focus({ preventScroll: true });
    area.select();
  }, []);

  useLayoutEffect(() => onInput(value), [onInput, value]);

  useLayoutEffect(() => {
    if (caret.current === null) return;
    ref.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value]);

  /** Replaces the text, keeping numbers sequential and the caret at `pos` of the unrenumbered text. */
  const update = (text: string, pos: number) => {
    caret.current = renumber(text.slice(0, pos)).length;
    setValue(renumber(text));
  };

  /** Enter on a list line starts the next item; on an empty item it ends the list. */
  const continueList = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const area = event.currentTarget;
    const pos = area.selectionStart;
    if (pos !== area.selectionEnd) return;
    const text = area.value;
    const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
    const lineEnd = text.indexOf("\n", pos);
    const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
    const prefix = nextPrefix(line);
    const own = prefixLength(line);
    if (!prefix || pos < lineStart + own) return;
    event.preventDefault();
    if (line.trim() === line.slice(0, own).trim()) {
      update(text.slice(0, lineStart) + text.slice(lineStart + line.length), lineStart);
    } else {
      update(`${text.slice(0, pos)}\n${prefix}${text.slice(pos)}`, pos + 1 + prefix.length);
    }
  };

  const z = view.zoom;
  const b = normalizeBox(element);
  const decoration = [element.underline ? "underline" : "", element.strike ? "line-through" : ""].filter(Boolean).join(" ");
  const base: CSSProperties = {
    position: "absolute",
    font: textFont(element, theme, z),
    lineHeight: LINE_HEIGHT,
    padding: 0,
    margin: 0,
    border: "none",
    outline: "none",
    background: "transparent",
    resize: "none",
    overflow: "hidden",
    color: textColorOf(element, theme),
    textAlign: textAlignOf(element),
    textDecoration: decoration || "none",
  };
  let style: CSSProperties;
  if (element.type === "frame") {
    style = {
      ...base,
      font: fontFor(13 * z, theme, 500),
      color: theme.muted,
      textAlign: "left",
      textDecoration: "none",
      left: (b.x + 2) * z + view.x,
      top: (b.y - FRAME_LABEL_HEIGHT) * z + view.y,
      width: Math.max(b.w, 160) * z,
      height: FRAME_LABEL_HEIGHT * z,
      lineHeight: `${FRAME_LABEL_HEIGHT * z}px`,
      whiteSpace: "nowrap",
    };
  } else if (element.type === "text") {
    // Sized to the placeholder too, so it is not cut off while the text is empty.
    const layout = layoutText({ ...element, w: 0 }, theme, value || placeholder);
    style = {
      ...base,
      left: b.x * z + view.x,
      top: b.y * z + view.y,
      width: layout.w * z + element.fontSize * z,
      height: layout.h * z,
      whiteSpace: "pre",
    };
  } else {
    const layout = layoutText(element, theme, value || placeholder);
    style = {
      ...base,
      left: layout.x * z + view.x,
      top: (element.type === "sticky" ? b.y + STICKY_PADDING : layout.y) * z + view.y,
      width: layout.w * z,
      height: (element.type === "sticky" ? b.h - STICKY_PADDING * 2 : layout.h) * z,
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
      onChange={(event) => {
        const area = event.target;
        const next = renumber(area.value);
        // Renumbering can change the length of the text before the caret; keep the caret in place.
        if (next !== area.value) update(area.value, area.selectionStart);
        else setValue(next);
      }}
      onBlur={finish}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey || element.type === "frame"))) {
          event.preventDefault();
          finish();
          return;
        }
        if (event.key === "Enter" && !event.shiftKey) continueList(event);
      }}
      style={style}
      className="z-10 placeholder:text-faint/70"
    />
  );
}

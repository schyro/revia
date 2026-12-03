import { useRef, type ReactNode } from "react";
import { MOTION, usePresence } from "../../lib/motion";

/**
 * Shows `children` when `open`, growing from zero height and fading in (200ms) when the user
 * opens it, and collapsing (160ms) before unmounting when it closes. Content that is open on
 * first render (app start, a teamspace switch, a remounted list) appears without motion.
 */
export function Collapse({ open, children, className = "" }: { open: boolean; children: ReactNode; className?: string }) {
  const state = usePresence(open, MOTION.base);
  // Entry animates only for content opened after this component first rendered.
  const openedAtMount = useRef(open);
  if (!open) openedAtMount.current = false;
  if (!state) return null;
  return (
    <div data-state={state} data-enter={openedAtMount.current ? undefined : ""} className="m-collapse">
      <div className={className}>{children}</div>
    </div>
  );
}

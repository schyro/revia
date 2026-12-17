import { useEffect, useState } from "react";
import { useReducedMotion } from "../../lib/motion";

/** How long a load must take before the skeleton appears, so fast loads never flash it. */
const SHOW_AFTER_MS = 300;

/**
 * Placeholder for a page whose doc is still loading: a title bar and three text lines, shown
 * after a short delay. `inline` drops the title bar and page padding, for a page that
 * already renders its own title.
 */
export function PageSkeleton({ inline = false }: { inline?: boolean }) {
  const [visible, setVisible] = useState(false);
  const reduced = useReducedMotion();

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;
  const bar = `rounded-control bg-hover ${reduced ? "" : "animate-pulse"}`;
  return (
    <div aria-hidden className={`w-full ${inline ? "" : "mx-auto max-w-(--page-width) px-12 pt-14"}`}>
      {!inline && <div className={`h-9 w-2/5 ${bar}`} />}
      <div className={`${inline ? "" : "mt-8 "}flex flex-col gap-3`}>
        <div className={`h-4 w-full ${bar}`} />
        <div className={`h-4 w-11/12 ${bar}`} />
        <div className={`h-4 w-3/5 ${bar}`} />
      </div>
    </div>
  );
}

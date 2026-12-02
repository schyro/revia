import type { CSSProperties, ReactNode } from "react";
import { colorHex } from "./meta";

/** Tinted chip for select, multi-select and status values. */
export function OptionChip({ color, children, dot }: { color: string; children: ReactNode; dot?: boolean }) {
  return (
    <span
      style={{ "--c": colorHex(color) } as CSSProperties}
      className="inline-flex max-w-full items-center gap-1.5 truncate rounded-[6px] bg-[color-mix(in_srgb,var(--c)_16%,transparent)] px-1.5 py-0.5 text-[12px] leading-4 font-medium text-[color-mix(in_srgb,var(--c)_70%,var(--text))]"
    >
      {dot && <span className="size-1.5 shrink-0 rounded-full bg-(--c)" />}
      <span className="truncate">{children}</span>
    </span>
  );
}

export function ColorDot({ color, className = "" }: { color: string; className?: string }) {
  return (
    <span
      style={{ background: colorHex(color), boxShadow: `0 0 8px ${colorHex(color)}` }}
      className={`inline-block size-2 shrink-0 rounded-full ${className}`}
    />
  );
}

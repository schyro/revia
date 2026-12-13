import { useState } from "react";

/** The app's checkbox: a 16px box filled with --accent and a drawn tick when checked. */
export function CheckBox({ checked, onClick, label }: { checked: boolean; onClick?: () => void; label?: string }) {
  // The tick draws only when the user checks the box, not when a checked box first renders.
  const [toggled, setToggled] = useState(false);
  return (
    <button
      type="button"
      role="checkbox"
      aria-label={label}
      aria-checked={checked}
      onClick={
        onClick &&
        (() => {
          setToggled(true);
          onClick();
        })
      }
      className={`m-press m-press-box grid size-4 place-items-center rounded-[5px] border ${
        checked ? "border-transparent bg-accent text-on-accent" : "border-line-strong bg-panel"
      }`}
    >
      {checked && (
        // Lucide "check" as a stroke that can be drawn.
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" className="size-3">
          <path d="M20 6 9 17l-5-5" pathLength={1} className={toggled ? "m-tick" : undefined} />
        </svg>
      )}
    </button>
  );
}

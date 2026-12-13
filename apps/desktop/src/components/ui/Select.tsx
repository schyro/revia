import { useRef, useState } from "react";
import {
  autoUpdate,
  flip,
  FloatingFocusManager,
  FloatingPortal,
  offset,
  shift,
  size,
  useClick,
  useDismiss,
  useFloating,
  useInteractions,
  useListNavigation,
  useRole,
  useTypeahead,
} from "@floating-ui/react";
import { Check, ChevronDown } from "lucide-react";
import { MOTION, usePresence } from "../../lib/motion";
import { enterFrom } from "./Popover";

/**
 * A single-choice dropdown styled like the app's menus. The list opens on the selected option
 * and supports arrow keys, Home/End, type-to-find, Enter or Space to choose and Escape to close.
 */
export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const state = usePresence(open, MOTION.fast);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const listRef = useRef<(HTMLElement | null)[]>([]);
  const labelsRef = useRef<(string | null)[]>([]);
  labelsRef.current = options.map((option) => option.label);

  const { refs, floatingStyles, context, placement } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: "bottom-end",
    middleware: [
      offset(6),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        apply({ rects, elements }) {
          elements.floating.style.minWidth = `${rects.reference.width}px`;
        },
      }),
    ],
    whileElementsMounted: autoUpdate,
  });

  const choose = (index: number) => {
    const option = options[index];
    if (option) onChange(option.value);
    setOpen(false);
  };

  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions([
    useClick(context),
    useDismiss(context),
    useRole(context, { role: "listbox" }),
    useListNavigation(context, { listRef, activeIndex, selectedIndex, onNavigate: setActiveIndex, loop: true }),
    useTypeahead(context, {
      listRef: labelsRef,
      activeIndex,
      selectedIndex,
      onMatch: (index) => (open ? setActiveIndex(index) : choose(index)),
    }),
  ]);

  return (
    <>
      <button
        type="button"
        ref={refs.setReference}
        aria-label={label}
        {...getReferenceProps()}
        className={`flex items-center gap-2 rounded-control border bg-surface py-1.5 pr-2 pl-2.5 text-[13.5px] text-fg outline-none transition-colors hover:border-line-strong focus-visible:border-accent ${
          open ? "border-line-strong" : "border-line"
        }`}
      >
        <span>{options[selectedIndex]?.label}</span>
        <ChevronDown aria-hidden className={`size-3.5 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {state && (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false}>
            <div ref={refs.setFloating} style={floatingStyles} {...getFloatingProps()} className="z-50 outline-none">
              <div
                data-menu
                data-state={state}
                style={enterFrom(placement, 0.96)}
                className="m-popover rounded-[12px] border border-line-strong bg-panel-2 p-1 text-fg shadow-[0_16px_40px_-12px_rgba(0,0,0,0.45)]"
              >
                {options.map((option, index) => {
                  const selected = index === selectedIndex;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      tabIndex={index === activeIndex ? 0 : -1}
                      ref={(node) => {
                        listRef.current[index] = node;
                      }}
                      {...getItemProps({ onClick: () => choose(index) })}
                      className={`flex w-full items-center gap-6 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] outline-none ${
                        index === activeIndex ? "bg-hover" : ""
                      } ${selected ? "text-fg" : "text-fg/90"}`}
                    >
                      <span className="flex-1">{option.label}</span>
                      <Check aria-hidden className={`size-3.5 text-accent ${selected ? "" : "invisible"}`} />
                    </button>
                  );
                })}
              </div>
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}

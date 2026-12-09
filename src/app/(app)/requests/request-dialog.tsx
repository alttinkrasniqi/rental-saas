"use client";

import { useEffect, useId, useRef } from "react";

// Mobile bottom sheet / desktop centred dialog (mockup M1-03 2b–2d, design
// system "Sheet" proposal). Native <dialog> + showModal(): focus moves inside,
// Tab stays inside, Escape closes, the page behind is inert.
export function RequestDialog({
  open,
  title,
  onClose,
  children,
  busy = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** While an action runs, Escape / backdrop do not close it. */
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      try {
        d.showModal();
      } catch {
        d.setAttribute("open", "");
      }
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="mb-0 mt-auto w-full max-w-full rounded-t-2xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/50 sm:m-auto sm:max-w-md sm:rounded-2xl"
    >
      {open && (
        <div className="max-h-[85vh] overflow-y-auto p-5">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden="true" />
          <h2 id={titleId} className="text-lg font-bold tracking-tight">
            {title}
          </h2>
          <div className="mt-3 space-y-3">{children}</div>
        </div>
      )}
    </dialog>
  );
}

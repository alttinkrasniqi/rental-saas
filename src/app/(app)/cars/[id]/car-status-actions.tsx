"use client";

import { useTransition } from "react";
import { setVehicleStatus } from "../actions";
import { MANUAL_STATUS_OPTIONS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { ManualCarStatus } from "@/lib/availability";
import { useT } from "@/lib/i18n/provider";

// ADR-0005 (VEH-00a): only the statuses a person decides on purpose can be set
// here. "Automatic" clears a manual hold; Rented / Reserved / Available are
// then calculated from the car's bookings.
export function CarStatusActions({ id, current }: { id: string; current: ManualCarStatus }) {
  const [pending, startTransition] = useTransition();
  const t = useT();

  return (
    <div className="flex flex-wrap gap-2">
      {MANUAL_STATUS_OPTIONS.map(({ value: s, label }) => (
        <button
          key={s}
          type="button"
          disabled={pending || s === current}
          onClick={() => startTransition(() => setVehicleStatus(id, s))}
          className={cn(
            "h-11 rounded-md border px-3 text-sm font-medium transition-colors disabled:opacity-60",
            s === current
              ? "border-primary bg-primary/10 text-primary"
              : "border-input bg-card text-muted-foreground hover:bg-muted"
          )}
        >
          {t(label)}
        </button>
      ))}
    </div>
  );
}

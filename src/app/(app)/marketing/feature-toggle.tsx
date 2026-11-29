"use client";

import { useFormStatus } from "react-dom";
import { setMarketingFeature } from "./marketing-actions";

function Switch({ on }: { on: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-pressed={on}
      className={
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 " +
        (on ? "bg-emerald-500" : "bg-foreground/20")
      }
    >
      <span
        className={
          "inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform " +
          (on ? "translate-x-6" : "translate-x-1")
        }
      />
    </button>
  );
}

export function FeatureToggle({ feature, on }: { feature: string; on: boolean }) {
  return (
    <form action={setMarketingFeature}>
      <input type="hidden" name="feature" value={feature} />
      <input type="hidden" name="on" value={on ? "0" : "1"} />
      <Switch on={on} />
    </form>
  );
}

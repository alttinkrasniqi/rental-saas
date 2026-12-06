import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";

// PRD M1-01 design D1(c): an action on this screen that someone else does →
// no button, one quiet line saying who does it. Pass already-translated text.
export function LockLine({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-start gap-2 rounded-xl border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground", className)}>
      <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

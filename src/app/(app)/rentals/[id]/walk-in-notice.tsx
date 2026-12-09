"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { MessageCircle, Phone } from "lucide-react";
import { useT } from "@/lib/i18n/provider";

export type WalkInCustomer = { id: string; name: string; waHref: string | null; callHref: string | null; text: string };

// BKG-01b (PDR-0007 §2 team addition, mockup 3b): after an office booking
// declined online request(s), offer a one-tap WhatsApp to each web customer so
// nobody is left believing the car is theirs. The same button stays in
// Requests → History.
export function WalkInNotice({ count, customers }: { count: number; customers: WalkInCustomer[] }) {
  const t = useT();
  const fired = useRef(false);
  useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    toast.info(t(count === 1 ? "The online request for this car was declined." : "{n} online requests for this car were declined.", { n: count }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div role="status" className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-start gap-3 p-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
          <MessageCircle className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{t("Tell the online customer")}</p>
          <p className="text-xs text-muted-foreground">
            {t(count === 1 ? "The online request for this car was declined." : "{n} online requests for this car were declined.", { n: count })}
          </p>
        </div>
      </div>
      <div className="space-y-4 border-t border-border/60 p-5">
        {customers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("Open Requests → History to message the customer.")}{" "}
            <Link href="/requests" className="font-semibold text-primary hover:underline">
              {t("Requests")}
            </Link>
          </p>
        ) : (
          customers.map((c) => (
            <div key={c.id} className="space-y-2">
              <p className="text-sm">{t("{name} was waiting for a confirmation for this car.", { name: c.name })}</p>
              <p className="rounded-xl bg-muted/50 px-3 py-2 text-sm">{c.text}</p>
              <div className="flex flex-wrap gap-2">
                {c.waHref && (
                  <a
                    href={c.waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" /> {t("Send on WhatsApp")}
                  </a>
                )}
                {c.callHref && (
                  <a
                    href={c.callHref}
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border px-4 text-sm font-semibold transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={t("Call {name}", { name: c.name })}
                  >
                    <Phone className="h-4 w-4" aria-hidden="true" /> {t("Call")}
                  </a>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getBusiness } from "@/lib/business";
import { getT } from "@/lib/i18n/server";
import { getPageCaps } from "@/lib/page-caps";
import { PageHeader } from "@/components/page-header";
import { loadBlockedPhones, loadRequestsBoard } from "@/lib/booking-requests.server";
import { RequestsBoard } from "./requests-board";
import { RequestsList } from "./requests-list";
import { BlockedNumbers } from "./blocked-numbers";

export const dynamic = "force-dynamic";

/** Server time for the countdown's first render (the browser then ticks on its own). */
function serverNow(): number {
  return Date.now();
}

// BKG-01b / BKG-02 (PRs 3.13 + 3.14, mockup M1-03 §2): online booking
// requests. Reads with the caller's RLS client, scoped by business_id
// (loadRequestsBoard). What a person may do is decided here for DISPLAY only;
// every action re-checks on the server (authorize + the database function).
export default async function RequestsPage() {
  const t = await getT();
  const business = await getBusiness();
  if (!business) redirect("/onboarding");
  const { can } = await getPageCaps();
  const supabase = await createClient();

  const [board, blocked] = await Promise.all([
    loadRequestsBoard(supabase, business.id),
    can.manager ? loadBlockedPhones(supabase, business.id) : Promise.resolve(null),
  ]);
  const holdHours = (business as unknown as { request_hold_hours?: number }).request_hold_hours ?? 6;
  const caps = { decide: !!can["requests.decide"], manager: !!can.manager, priceOverride: !!can["pricing.override"] };

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader className={can.manager ? "mb-1" : undefined} title={t("Online requests")} subtitle={t("A car is held for {h} hours for each request.", { h: holdHours })} />
      {can.manager && (
        <p className="mb-4 text-xs text-muted-foreground">
          <Link href="/settings#online-requests" className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline">
            {t("Change the hold time and limits")}
          </Link>
        </p>
      )}

      {board.error && (
        <p role="alert" className="mb-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
          {t("Some requests couldn't be loaded. Reload the page.")}
        </p>
      )}

      <RequestsBoard
        pending={board.pending}
        expired={board.expired}
        decided={board.decided}
        nowMs={serverNow()}
        caps={caps}
        currency={business.currency || "EUR"}
      >
        <RequestsList items={board.legacy} canDecide={caps.decide} />
        {blocked && <BlockedNumbers items={blocked.items} error={blocked.error} />}
      </RequestsBoard>
    </div>
  );
}

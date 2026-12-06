"use server";

import { createClient } from "@/lib/supabase/server";
import { authorize, type AuthzContext } from "@/lib/authorize";

export type SearchHit = {
  type: "client" | "car";
  id: string;
  title: string;
  subtitle: string;
};

// Global search across the business's clients and cars. Query is sanitized so
// it can't break the PostgREST or-filter syntax.
// SEC-02 E (plan §4.5 row 24): any of `rentals`, `clients`, `cars`; returns []
// on refusal. Clients are searched only with Rentals or Clients, cars only with
// Rentals or Cars (an agent picks both while booking); rows scoped to the business.
export async function globalSearch(qRaw: string): Promise<SearchHit[]> {
  const q = (typeof qRaw === "string" ? qRaw : "").replace(/[,()*%]/g, " ").trim().slice(0, 100);
  if (q.length < 2) return [];
  let ctx: AuthzContext;
  try {
    ctx = await authorize(["rentals", "clients", "cars"], { action: "globalSearch" });
  } catch {
    return [];
  }
  const canClients = ctx.can("rentals") || ctx.can("clients");
  const canCars = ctx.can("rentals") || ctx.can("cars");
  const supabase = await createClient();
  const like = `%${q}%`;
  const none = Promise.resolve({ data: [] as any[] });

  const [{ data: clients }, { data: cars }] = await Promise.all([
    !canClients ? none : supabase
      .from("clients")
      .select("id, full_name, phone")
      .eq("business_id", ctx.businessId)
      .eq("deleted", false)
      .or(`full_name.ilike.${like},phone.ilike.${like},email.ilike.${like}`)
      .order("full_name", { ascending: true })
      .limit(6),
    !canCars ? none : supabase
      .from("vehicles")
      .select("id, make, model, plate")
      .eq("business_id", ctx.businessId)
      .eq("archived", false)
      .or(`make.ilike.${like},model.ilike.${like},plate.ilike.${like}`)
      .order("make", { ascending: true })
      .limit(6),
  ]);

  const hits: SearchHit[] = [];
  for (const c of clients ?? []) hits.push({ type: "client", id: c.id, title: c.full_name, subtitle: c.phone || "" });
  for (const v of cars ?? []) hits.push({ type: "car", id: v.id, title: `${v.make} ${v.model}`, subtitle: v.plate });
  return hits;
}

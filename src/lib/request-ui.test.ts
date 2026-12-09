import { describe, expect, it } from "vitest";
import { REQUEST_ACTION_MESSAGES, type RequestActionCode } from "./booking-requests";
import { SQ } from "./i18n/dict";
import {
  approvedWaText,
  contactWaText,
  dmyHmLocal,
  dmyLocal,
  holdBadge,
  holdUntilText,
  localDays,
  minutesLeft,
  noHoldReasonKey,
  parseAmountToCents,
  publicView,
  requestButtons,
  sameDayWaText,
  toastForCode,
  walkInKey,
} from "./request-ui";

const NOW = Date.parse("2026-12-09T10:00:00Z"); // 11:00 in Tirane (winter, UTC+1)
const at = (mins: number) => new Date(NOW + mins * 60_000).toISOString();

describe("hold countdown badge", () => {
  it("shows hours and minutes for a live hold", () => {
    const b = holdBadge("live", at(200), NOW);
    expect(b).toEqual({ key: "Held for {h} h {m} min more", vars: { h: 3, m: 20 }, tone: "warn", live: true });
  });
  it("drops the minutes on a whole hour", () => {
    expect(holdBadge("live", at(120), NOW)).toMatchObject({ key: "Held for {h} h more", vars: { h: 2 }, tone: "warn" });
  });
  it("turns urgent under one hour and never shows 0 min", () => {
    expect(holdBadge("live", at(40), NOW)).toMatchObject({ key: "Held for {m} min more", vars: { m: 40 }, tone: "urgent" });
    expect(holdBadge("live", new Date(NOW + 20_000).toISOString(), NOW)).toMatchObject({ vars: { m: 1 }, tone: "urgent" });
  });
  it("a live hold whose end passed while the page was open reads as expired", () => {
    expect(holdBadge("live", at(-1), NOW)).toEqual({ key: "Hold expired", tone: "neutral", live: false });
    expect(holdBadge("live", at(0), NOW).live).toBe(false);
  });
  it("other states", () => {
    expect(holdBadge("expired", at(30), NOW).key).toBe("Hold expired");
    expect(holdBadge("none", null, NOW).key).toBe("No hold");
    expect(holdBadge("released", at(30), NOW).key).toBe("Hold released");
    expect(holdBadge("live", null, NOW).key).toBe("Hold expired");
    expect(holdBadge("live", "not a date", NOW).key).toBe("Hold expired");
  });
  it("ticks: the same hold one minute later loses a minute", () => {
    expect(holdBadge("live", at(200), NOW + 60_000).vars).toEqual({ h: 3, m: 19 });
  });
  it("minutesLeft never goes negative", () => {
    expect(minutesLeft(at(-30), NOW)).toBe(0);
    expect(minutesLeft(null, NOW)).toBe(0);
    expect(minutesLeft(at(90), NOW)).toBe(90);
  });
  it("every badge key has an Albanian translation", () => {
    for (const k of ["Held for {h} h {m} min more", "Held for {h} h more", "Held for {m} min more", "Hold expired", "No hold", "Hold released"]) {
      expect(SQ[k], k).toBeTruthy();
    }
    expect(SQ["Held for {h} h {m} min more"]).toBe("Mbahet edhe {h} orë {m} min");
    expect(SQ["Hold expired"]).toBe("Afati skadoi");
  });
  it("no-hold reasons are explained", () => {
    expect(noHoldReasonKey("phone_limit")).toBeTruthy();
    expect(noHoldReasonKey("business_cap")).toBeTruthy();
    expect(noHoldReasonKey(null)).toBeNull();
    expect(SQ[noHoldReasonKey("phone_limit")!]).toBeTruthy();
    expect(SQ[noHoldReasonKey("business_cap")!]).toBeTruthy();
  });
});

describe("action answer -> toast", () => {
  it("success codes are success toasts with their message", () => {
    expect(toastForCode("approved", true)).toEqual({ kind: "success", key: REQUEST_ACTION_MESSAGES.approved });
    expect(toastForCode("declined", true).kind).toBe("success");
    expect(toastForCode("released", true).kind).toBe("success");
    expect(toastForCode("unblocked", true).kind).toBe("success");
  });
  it("already blocked / already handled are informational, not errors", () => {
    expect(toastForCode("already_blocked", true).kind).toBe("info");
    expect(toastForCode("already_handled", false)).toEqual({ kind: "info", key: REQUEST_ACTION_MESSAGES.already_handled });
  });
  it("refusals are errors with the code's message", () => {
    expect(toastForCode("car_booked", false)).toEqual({ kind: "error", key: REQUEST_ACTION_MESSAGES.car_booked });
    expect(toastForCode("override_forbidden", false).kind).toBe("error");
  });
  it("unknown or missing codes fall back safely", () => {
    expect(toastForCode(undefined, false)).toEqual({ kind: "error", key: REQUEST_ACTION_MESSAGES.failed });
    expect(toastForCode("nope" as RequestActionCode, false).key).toBe(REQUEST_ACTION_MESSAGES.failed);
    expect(toastForCode(undefined, true).kind).toBe("success");
  });
  it("every back-office message has an Albanian translation", () => {
    for (const [code, key] of Object.entries(REQUEST_ACTION_MESSAGES)) expect(SQ[key], code).toBeTruthy();
  });
});

describe("permission-gated buttons (display only)", () => {
  const all = { decide: true, manager: true, priceOverride: true };
  const agent = { decide: true, manager: false, priceOverride: false };
  const none = { decide: false, manager: false, priceOverride: false };

  it("owner/manager on a live request sees everything", () => {
    expect(requestButtons(all, { group: "pending", holdState: "live" })).toEqual({
      approve: true, decline: true, release: true, block: true, priceOverride: true, lockLine: false,
    });
  });
  it("an agent with requests.decide can decide and release, not block or change the price", () => {
    expect(requestButtons(agent, { group: "pending", holdState: "live" })).toEqual({
      approve: true, decline: true, release: true, block: false, priceOverride: false, lockLine: false,
    });
  });
  it("without requests.decide: only the who-decides line (call/WhatsApp stay)", () => {
    expect(requestButtons(none, { group: "pending", holdState: "live" })).toEqual({
      approve: false, decline: false, release: false, block: false, priceOverride: false, lockLine: true,
    });
  });
  it("release only while the hold is live (also after it ran out on screen)", () => {
    expect(requestButtons(all, { group: "pending", holdState: "none" }).release).toBe(false);
    expect(requestButtons(all, { group: "expired", holdState: "expired" }).release).toBe(false);
    expect(requestButtons(all, { group: "pending", holdState: "live", liveNow: false }).release).toBe(false);
  });
  it("expired requests can still be approved", () => {
    expect(requestButtons(all, { group: "expired", holdState: "expired" }).approve).toBe(true);
  });
  it("decided requests have no action buttons", () => {
    expect(requestButtons(all, { group: "decided", holdState: "expired" })).toEqual({
      approve: false, decline: false, release: false, block: false, priceOverride: false, lockLine: false,
    });
  });
});

describe("typed amount -> cents", () => {
  it.each([
    ["330", 33000],
    ["330,50", 33050],
    ["330.5", 33050],
    ["€ 1.234,50", 123450],
    ["1,234.50", 123450],
    ["0", 0],
    ["12.345", 1234500], // Kosovo style: dot = thousands
  ])("%s -> %i", (input, cents) => expect(parseAmountToCents(input)).toBe(cents));
  it.each(["", "abc", "-5", "1,2,3", "12.3456", "99999999999"])("refuses %s", (input) => expect(parseAmountToCents(input)).toBeNull());
});

describe("local dates (Europe/Tirane)", () => {
  it("formats on the Tirane day and clock, whatever the machine's zone", () => {
    expect(dmyLocal("2026-12-09T23:30:00Z")).toBe("10/12/2026"); // 00:30 next day in Tirane
    expect(dmyHmLocal("2026-12-09T08:00:00Z")).toBe("09/12/2026 09:00");
    expect(holdUntilText("2026-12-05T09:00:00Z")).toBe("10:00, 05/12/2026");
  });
  it("counts rental days on local days", () => {
    expect(localDays("2026-12-06T08:00:00Z", "2026-12-09T17:00:00Z")).toBe(3);
    expect(localDays("2026-12-06T08:00:00Z", "2026-12-06T17:00:00Z")).toBe(1);
  });
});

describe("WhatsApp texts (always Albanian, never 'e rezervova')", () => {
  it("approval / same-day / contact texts", () => {
    expect(approvedWaText("Golf 7", "06/12/2026", "09/12/2026")).toContain("u konfirmua");
    expect(sameDayWaText("Golf 7")).toBe("Përshëndetje, a keni Golf 7 të lirë për sot?");
    expect(contactWaText("Golf 7", "01/01/2027", "15/02/2027")).toContain("01/01/2027 - 15/02/2027");
    expect(contactWaText("Golf 7", "", "")).not.toContain("datat");
    for (const s of [approvedWaText("A", "1", "2"), sameDayWaText("A"), contactWaText("A", "1", "2")]) {
      expect(s.toLowerCase()).not.toContain("rezervova");
    }
  });
});

describe("walk-in warning key", () => {
  it("changes when the car or dates change; return date ignored when open-ended", () => {
    const base = { carId: "c1", pickupDate: "2026-12-10", returnDate: "2026-12-12", openEnded: false };
    expect(walkInKey(base)).toBe(walkInKey({ ...base }));
    expect(walkInKey(base)).not.toBe(walkInKey({ ...base, carId: "c2" }));
    expect(walkInKey(base)).not.toBe(walkInKey({ ...base, returnDate: "2026-12-13" }));
    expect(walkInKey({ ...base, openEnded: true })).toBe(walkInKey({ ...base, openEnded: true, returnDate: "x" }));
  });
});

describe("public answer -> screen", () => {
  it("maps codes to the right view", () => {
    expect(publicView({ ok: true, code: "held" })).toBe("sent_held");
    expect(publicView({ ok: true, code: "stored_without_hold" })).toBe("sent");
    expect(publicView({ ok: false, code: "already_requested" })).toBe("info");
    expect(publicView({ ok: false, code: "too_soon", contact: true })).toBe("contact");
    expect(publicView({ ok: false, code: "phone_blocked", contact: true })).toBe("contact");
    expect(publicView({ ok: false, code: "car_held" })).toBe("error");
  });
  it("a failed send keeps the form (the visitor can try again)", () => {
    expect(publicView({ ok: false, code: "failed", contact: true })).toBe("error");
  });
});

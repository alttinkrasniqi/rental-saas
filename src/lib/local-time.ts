// Wall-clock time in a named time zone <-> instants (BKG-01b, known issue #13 for
// the public request path). Europe/Tirane until ADR-0007 (business time zone).
// Pure: Intl only, no Next / Supabase imports. Works the same whatever TZ the
// server process runs in.
import { BOOKING_TIME_ZONE, addDays, localDay } from "./availability";

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function parts(at: Date, timeZone: string) {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    fmtCache.set(timeZone, f);
  }
  const p = f.formatToParts(at);
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? "0");
  return { y: n("year"), mo: n("month"), d: n("day"), h: n("hour") % 24, mi: n("minute"), s: n("second") };
}

/** Offset of `timeZone` from UTC at instant `at`, in ms (Tirane: +1 h winter, +2 h summer). */
export function zoneOffsetMs(at: Date, timeZone: string = BOOKING_TIME_ZONE): number {
  const p = parts(at, timeZone);
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{2}):(\d{2})$/;

/**
 * The instant at which the clock in `timeZone` shows `day` `time`
 * ("2026-12-20", "09:00"). Null for a malformed or impossible date.
 */
export function localToUtc(day: string, time: string, timeZone: string = BOOKING_TIME_ZONE): Date | null {
  const dm = DAY_RE.exec(String(day ?? ""));
  const tm = TIME_RE.exec(String(time ?? ""));
  if (!dm || !tm) return null;
  const [y, mo, d, h, mi] = [Number(dm[1]), Number(dm[2]), Number(dm[3]), Number(tm[1]), Number(tm[2])];
  if (h > 23 || mi > 59) return null;
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  const off1 = zoneOffsetMs(new Date(guess), timeZone);
  let t = guess - off1;
  const off2 = zoneOffsetMs(new Date(t), timeZone);
  if (off2 !== off1) t = guess - off2;
  return new Date(t);
}

/** "HH:mm" on the local clock of `timeZone`. */
export function localClock(at: Date | string, timeZone: string = BOOKING_TIME_ZONE): string {
  const p = parts(typeof at === "string" ? new Date(at) : at, timeZone);
  return `${String(p.h).padStart(2, "0")}:${String(p.mi).padStart(2, "0")}`;
}

/** "dd/MM" of the local day of `at` in `timeZone`. */
export function localDayMonth(at: Date | string, timeZone: string = BOOKING_TIME_ZONE): string {
  const day = localDay(at, timeZone);
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/** `day` + 12 calendar months, like Postgres `date + interval '12 months'` (29 Feb -> 28 Feb). */
export function addTwelveMonths(day: string): string {
  const y = Number(day.slice(0, 4)) + 1;
  const mo = day.slice(5, 7);
  let d = Number(day.slice(8, 10));
  const last = new Date(Date.UTC(y, Number(mo), 0)).getUTCDate();
  if (d > last) d = last;
  return `${y}-${mo}-${String(d).padStart(2, "0")}`;
}

/** Whole calendar days from `from` to `to` (YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export { addDays, localDay, BOOKING_TIME_ZONE };

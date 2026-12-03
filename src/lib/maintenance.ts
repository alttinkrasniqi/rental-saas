// Mileage-based service status — pure logic (no Next imports), reused by the
// dashboard and the maintenance report. A car needs a service when its current
// odometer reaches (last service km + interval).

export type KmService = {
  currentKm: number;
  lastServiceKm: number;
  intervalKm: number;
  nextServiceKm: number; // when the next service is due, in km
  kmUntil: number; // nextServiceKm - currentKm (negative = overdue)
  overdue: boolean;
  dueSoon: boolean;
};

export function kmServiceStatus(
  currentKm: number | null | undefined,
  lastServiceKm: number | null | undefined,
  intervalKm: number | null | undefined,
  dueSoonKm = 500
): KmService | null {
  if (!intervalKm || intervalKm <= 0) return null; // not configured
  if (currentKm == null) return null;
  const last = lastServiceKm ?? 0;
  const nextServiceKm = last + intervalKm;
  const kmUntil = nextServiceKm - currentKm;
  return {
    currentKm,
    lastServiceKm: last,
    intervalKm,
    nextServiceKm,
    kmUntil,
    overdue: kmUntil < 0,
    dueSoon: kmUntil >= 0 && kmUntil <= dueSoonKm,
  };
}

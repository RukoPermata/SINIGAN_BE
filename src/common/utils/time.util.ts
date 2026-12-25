const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const CIVIL_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Parse 'HH:mm' in 24-hour form to minutes since midnight, or null if invalid.
 */
export function parseTimeMinutes(hhmm: string): number | null {
  const match = TIME_PATTERN.exec(hhmm);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Convert 'HH:mm' string to total minutes since midnight (0 for invalid input).
 */
export function toMinutes(hhmm: string): number {
  return parseTimeMinutes(hhmm) ?? 0;
}

/**
 * A same-day half-open interval [start, end) requires valid times and start < end.
 */
export function isValidInterval(startTime: string, endTime: string): boolean {
  const start = parseTimeMinutes(startTime);
  const end = parseTimeMinutes(endTime);
  return start !== null && end !== null && start < end;
}

/**
 * Half-open interval overlap check: [startA, endA) vs [startB, endB).
 */
export function rangesOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number,
): boolean {
  return startA < endB && startB < endA;
}

/**
 * True when value is a real calendar date in strict YYYY-MM-DD form.
 */
export function isValidCivilDate(value: string): boolean {
  const match = CIVIL_DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * WIB (UTC+07:00) civil date of an instant, as YYYY-MM-DD.
 */
export function wibCivilDate(instant: Date = new Date()): string {
  const wib = new Date(instant.getTime() + WIB_OFFSET_MS);
  return wib.toISOString().slice(0, 10);
}

/**
 * WIB weekday of an instant: Monday 1 through Sunday 7.
 */
export function wibDayOfWeek(instant: Date = new Date()): number {
  const wib = new Date(instant.getTime() + WIB_OFFSET_MS);
  const day = wib.getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * Inclusive civil-date bounds of the WIB month containing the instant.
 */
export function wibMonthBounds(instant: Date = new Date()): {
  start: string;
  end: string;
} {
  const wib = new Date(instant.getTime() + WIB_OFFSET_MS);
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth();
  const start = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const end = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
  return { start, end };
}

/**
 * Normalizes a stored civil `date` column value to `YYYY-MM-DD`.
 *
 * `drizzle-orm/bun-sql` returns a `date` column as a `Date` at UTC midnight
 * even when the column is declared `mode: 'string'`, so a stored civil date
 * must be normalized before it is used as one. A string is already civil; a
 * `Date` is its UTC calendar day (the value is stored at UTC midnight, so no
 * zone conversion is applied). Returns null for anything else.
 */
export function civilDateOf(value: unknown): string | null {
  if (typeof value === 'string') {
    const head = value.slice(0, 10);
    return isValidCivilDate(head) ? head : null;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toISOString().slice(0, 10);
  }
  return null;
}

/**
 * Format an instant as YYYY-MM-DD in UTC (audit timestamps remain instants).
 */
export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * The UTC instant of a WIB wall-clock civil date + time.
 *
 * Asia/Jakarta is UTC+07:00 with no daylight saving, so the instant is the
 * civil wall-clock minus seven hours. Returns null for invalid input.
 */
export function wibStartInstant(civilDate: string, time: string): Date | null {
  if (!isValidCivilDate(civilDate)) return null;
  const minutes = parseTimeMinutes(time);
  if (minutes === null) return null;
  const [year, month, day] = civilDate.split('-').map(Number);
  return new Date(
    Date.UTC(year, month - 1, day, Math.floor(minutes / 60), minutes % 60) -
      WIB_OFFSET_MS,
  );
}

/**
 * Whether the WIB start of a civil date + time has already been reached at
 * [now]. Past starts are refused for new writes, independent of device zone.
 */
export function isPastStart(
  civilDate: string,
  time: string,
  now: Date = new Date(),
): boolean {
  const start = wibStartInstant(civilDate, time);
  if (start === null) return false;
  return start.getTime() <= now.getTime();
}

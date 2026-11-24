/**
 * Convert 'HH:mm' string to total minutes since midnight.
 */
export function toMinutes(hhmm: string): number {
  const parts = hhmm.split(':');
  if (parts.length !== 2) return 0;
  const hour = Number.parseInt(parts[0], 10);
  const minute = Number.parseInt(parts[1], 10);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return 0;
  return hour * 60 + minute;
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
 * Format Date as YYYY-MM-DD (UTC).
 */
export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

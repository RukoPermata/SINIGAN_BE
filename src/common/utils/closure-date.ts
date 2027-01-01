import { BadRequestException } from '@nestjs/common';
import { isValidCivilDate, wibCivilDate } from './time.util';

const DAY_MS = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const LEGACY_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export const CLOSURE_DATE_GUIDANCE =
  'Closure dates must be YYYY-MM-DD civil dates (Asia/Jakarta). Legacy timestamps are accepted only at WIB or UTC midnight; update the client.';

function isWholeDay(ms: number): boolean {
  return ((ms % DAY_MS) + DAY_MS) % DAY_MS === 0;
}

/**
 * Accept a civil date or a documented legacy midnight timestamp and return
 * the WIB civil date. Anything else is ambiguous and rejected with guidance.
 */
export function parseClosureDateInput(value: string): string {
  if (typeof value === 'string' && isValidCivilDate(value)) return value;
  const match =
    typeof value === 'string' ? LEGACY_TIMESTAMP.exec(value) : null;
  if (!match || !isValidCivilDate(`${match[1]}-${match[2]}-${match[3]}`)) {
    throw new BadRequestException(CLOSURE_DATE_GUIDANCE);
  }
  const zone = match[7];
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const atZero = hour === 0 && minute === 0 && second === 0;
  const documented =
    (zone === 'Z' && atZero) ||
    (zone === 'Z' && hour === 17 && minute === 0 && second === 0) ||
    (zone === '+07:00' && atZero);
  if (!documented) {
    throw new BadRequestException(CLOSURE_DATE_GUIDANCE);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(CLOSURE_DATE_GUIDANCE);
  }
  return wibCivilDate(parsed);
}

/** Store a civil date at UTC midnight so inclusive day queries stay simple. */
export function closureDateToStored(civilDate: string): Date {
  return new Date(`${civilDate}T00:00:00.000Z`);
}

/** Emit the WIB civil date of a stored closure timestamp. */
export function formatClosureDate(stored: Date): string {
  return wibCivilDate(stored);
}

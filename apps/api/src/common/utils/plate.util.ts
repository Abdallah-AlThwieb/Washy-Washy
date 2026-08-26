import { BadRequestException } from '@nestjs/common';

/**
 * Normalise a Jordanian plate to `REGION-NUMBER`.
 *
 * Jordanian plates are a 1–2 digit region code plus a 5–6 digit serial, and
 * customers type them every possible way: with a dash, with a space, with
 * Arabic-Indic digits, or as one run of numbers.
 *
 * Lives here rather than inside VehiclesService because it is pure, it is the
 * thing a cleaner squints at in a dark basement, and it is worth testing on
 * its own.
 */
export function normalisePlate(input: string): string {
  // Phone keyboards in Arabic produce ٠-٩ by default.
  const latin = input.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));

  // A separator the customer typed is authoritative. The split cannot be
  // inferred from a bare run of digits — "1234567" is a legitimate 12-34567
  // AND a legitimate 1-234567 — and guessing wrong sends the cleaner looking
  // for the wrong car.
  const typed = latin.match(/^\s*(\d{1,2})\s*[-/\s]\s*(\d{4,6})\s*$/);
  if (typed) return `${typed[1]}-${typed[2]}`;

  const digits = latin.replace(/\D/g, '');

  if (digits.length < 4 || digits.length > 8) {
    throw new BadRequestException({
      code: 'INVALID_PLATE',
      message: 'Enter a valid plate number, for example 21-45678.',
    });
  }

  // No separator: assume the conventional layout — two region digits once the
  // plate is long enough to need them, one otherwise.
  const regionLength = digits.length >= 7 ? 2 : 1;
  return `${digits.slice(0, regionLength)}-${digits.slice(regionLength)}`;
}

/** The region code portion of an already-normalised plate. */
export function plateRegion(normalised: string): string {
  return normalised.split('-')[0];
}

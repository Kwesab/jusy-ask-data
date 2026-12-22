/**
 * Ghana phone numbers — one rule for the browser and the server, so a number
 * the form accepts is a number the provider accepts.
 *
 * A full number is 10 digits starting with 0 (0241234567); +233 / 233 and
 * spaces or dashes are accepted while typing and normalised away.
 */

export const PHONE_EXAMPLE = "0241234567";

/** Digits only, 233… → 0…, e.g. "+233 24-123 4567" → "0241234567". */
export function normalizeGhanaPhone(input: string): string {
  let digits = String(input ?? "").replace(/\D/g, "");
  if (digits.startsWith("233")) digits = "0" + digits.slice(3);
  else if (digits && !digits.startsWith("0")) digits = "0" + digits;
  return digits;
}

/** Only digits, spaces, dashes, brackets and + — anything else is a typo. */
const ALLOWED_CHARS = /^[\d\s+()-]*$/;

/**
 * Why this isn't a full phone number yet, or null when it is. Written for the
 * person typing it.
 */
export function phoneNumberProblem(input: string): string | null {
  const raw = String(input ?? "").trim();
  if (!raw) return "Enter the phone number.";
  if (!ALLOWED_CHARS.test(raw)) return `Use digits only, e.g. ${PHONE_EXAMPLE}.`;
  // Count what was typed (233… counts as 0…), without padding a missing 0.
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("233")) digits = "0" + digits.slice(3);
  if (digits.length !== 10) return `That's ${digits.length} digits. A phone number has 10, e.g. ${PHONE_EXAMPLE}.`;
  if (!digits.startsWith("0")) return `A phone number starts with 0, e.g. ${PHONE_EXAMPLE}.`;
  return null;
}

export const isFullGhanaPhone = (input: string) => phoneNumberProblem(input) === null;

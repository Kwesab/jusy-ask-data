/**
 * Formatting rules from docs/DESIGN_STANDARD.md §4/§5.
 *
 * One place for money, dates and Ghana phone numbers so the whole site reads the
 * same way: `GHS 118.00`, `30 Sep 2026, 14:05`, `055 035 6817`.
 */

export const EM_DASH = "-";
export const CURRENCY = "GHS";

const DATE_LOCALE = "en-GB";

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

/** `118` → `"GHS 118.00"` (invalid/missing → `"—"`). */
export function formatMoney(value: unknown, { showSymbol = true } = {}): string {
  const number = toNumber(value);
  if (number === null) return EM_DASH;
  const formatted = number.toLocaleString(DATE_LOCALE, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return showSymbol ? `${CURRENCY} ${formatted}` : formatted;
}

/** Plain number with thousand separators. */
export function formatNumber(value: unknown, decimals = 0): string {
  const number = toNumber(value);
  if (number === null) return EM_DASH;
  return number.toLocaleString(DATE_LOCALE, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatPercent(value: unknown, decimals = 0): string {
  const number = toNumber(value);
  if (number === null) return EM_DASH;
  return `${number.toFixed(decimals)}%`;
}

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value as string);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** `"30 Sep 2026"`. */
export function formatDate(value: unknown): string {
  const date = toDate(value);
  if (!date) return EM_DASH;
  return date.toLocaleDateString(DATE_LOCALE, { dateStyle: "medium" });
}

/** `"30 Sep 2026, 14:05"`. */
export function formatDateTime(value: unknown): string {
  const date = toDate(value);
  if (!date) return EM_DASH;
  return date.toLocaleString(DATE_LOCALE, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * `"30 Sep 2026, 2:05 pm"` - an explicit am/pm, for messages a person reads
 * outside the app (support reports, WhatsApp). The app itself stays 24-hour.
 */
export function formatDateTimeAmPm(value: unknown): string {
  const date = toDate(value);
  if (!date) return EM_DASH;
  const day = date.toLocaleDateString(DATE_LOCALE, { dateStyle: "medium" });
  const time = date
    .toLocaleTimeString(DATE_LOCALE, { hour: "numeric", minute: "2-digit", hour12: true })
    .toLowerCase();
  return `${day}, ${time}`;
}


/** `3 Dec 2026` (en-GB medium) - the date line of the missing-order support report. */
export function formatReportDate(value: unknown): string {
  const date = toDate(value);
  if (!date) return EM_DASH;
  return date.toLocaleDateString(DATE_LOCALE, { dateStyle: "medium" });
}

/** `8:52 am` (12-hour clock, am/pm spelled out) - the time line of the missing-order support report. */
export function formatReportTime(value: unknown): string {
  const date = toDate(value);
  if (!date) return EM_DASH;
  return date
    .toLocaleTimeString(DATE_LOCALE, { hour: "numeric", minute: "2-digit", hour12: true })
    .toLowerCase();
}

/** `"14:05"`. */
export function formatTime(value: unknown): string {
  const date = toDate(value);
  if (!date) return EM_DASH;
  return date.toLocaleTimeString(DATE_LOCALE, { hour: "2-digit", minute: "2-digit" });
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Human-friendly recency: `"just now"`, `"12 min ago"`, `"3 h ago"`, `"2 days ago"`,
 * falling back to the full date once it is older than a week.
 */
export function formatRelative(value: unknown, now: number = Date.now()): string {
  const date = toDate(value);
  if (!date) return EM_DASH;

  const diff = now - date.getTime();
  if (diff < 0) return formatDateTime(value);
  if (diff < MINUTE) return "just now";
  if (diff < HOUR) {
    const minutes = Math.floor(diff / MINUTE);
    return `${minutes} min ago`;
  }
  if (diff < DAY) {
    const hours = Math.floor(diff / HOUR);
    return `${hours} h ago`;
  }
  if (diff < 7 * DAY) {
    const days = Math.floor(diff / DAY);
    return days === 1 ? "1 day ago" : `${days} days ago`;
  }
  return formatDate(value);
}

/** Whole days since a timestamp (never negative). */
export function ageInDays(value: unknown, now: number = Date.now()): number {
  const date = toDate(value);
  if (!date) return 0;
  return Math.max(0, Math.floor((now - date.getTime()) / DAY));
}

/** `"Today"`, `"1 day ago"`, `"5 days ago"`. */
export function ageLabel(value: unknown, now: number = Date.now()): string {
  const days = ageInDays(value, now);
  if (days === 0) return "Today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

/** `"0550356817"` → `"055 035 6817"` for display (leaves other formats alone). */
export function formatPhoneDisplay(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return EM_DASH;
  const digits = raw.replace(/\D/g, "");
  const local = digits.startsWith("233") ? `0${digits.slice(3)}` : digits;
  if (local.length !== 10) return raw;
  return `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
}

/** Payout/account numbers: keep the last 4 digits, mask the rest. */
export function maskAccountNumber(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return EM_DASH;
  return raw.replace(/\d(?=\d{4})/g, "*");
}

/** `"0550356817"` → `"055 ••• 6817"` for sharing a receipt publicly. */
export function maskPhoneDisplay(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return EM_DASH;
  const digits = raw.replace(/\D/g, "");
  const local = digits.startsWith("233") ? `0${digits.slice(3)}` : digits;
  if (local.length !== 10) return raw;
  return `${local.slice(0, 3)} ••• ${local.slice(6)}`;
}

/** `"BTN-2026-0001"` → `"BTN-2…0001"` for tight table cells (copy button still has the full value). */
export function truncateMiddle(value: unknown, max = 16): string {
  const raw = String(value ?? "");
  if (raw.length <= max) return raw;
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return `${raw.slice(0, head)}…${raw.slice(-tail)}`;
}
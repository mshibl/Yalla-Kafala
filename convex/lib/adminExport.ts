/**
 * Pure helpers for the finance admin (YKPAY plan item 17): which mode's
 * rows count in totals and exports (R7), the CSV writer that neutralises
 * spreadsheet formulas, and the limits the lists and exports keep to.
 *
 * Plain functions with no Convex imports, so they can be unit-tested.
 */
import {
  type DonationEnv,
  isLiveDeployment,
  type PaymobMode,
  parsePaymobMode,
} from "../donations/settings";
import { assertPiastres, PIASTRES_PER_POUND, type Piastres } from "./money";

/** The longest date range one export or one total covers. */
export const MAX_EXPORT_RANGE_MS = 366 * 24 * 60 * 60 * 1000;
/** Rows one export or one total reads at most; past it the result says so. */
export const MAX_EXPORT_ROWS = 10_000;
/** The longest note staff can write when they mark an alert handled. */
export const MAX_ALERT_NOTE_CHARS = 1_000;
/** History rows a detail view shows at most (per kind). */
export const DETAIL_HISTORY_LIMIT = 200;

/**
 * The one mode whose rows count in totals and exports. On the live
 * deployment that is always `live`: test and fake rows never count (R7).
 * Elsewhere it is the backend's own `PAYMOB_MODE`, so a test or local
 * backend can try the export with its own rows; with no mode set, `live`.
 */
export function countedMode(env: DonationEnv): PaymobMode {
  if (isLiveDeployment(env)) return "live";
  return parsePaymobMode(env.PAYMOB_MODE) ?? "live";
}

/** The first characters a spreadsheet reads as a formula or command. */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV cell. A value a spreadsheet would run as a formula (starting
 * with `=`, `+`, `-`, `@`, a tab or a carriage return) gets a leading `'`
 * so it shows as text (OWASP "CSV injection"). Cells with a comma, quote
 * or line break are quoted, quotes doubled.
 */
export function csvCell(value: string | number | bigint | undefined): string {
  if (value === undefined) return "";
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** One CSV line, ended with CRLF as RFC 4180 asks. */
export function csvLine(
  cells: readonly (string | number | bigint | undefined)[],
): string {
  return `${cells.map(csvCell).join(",")}\r\n`;
}

/**
 * Piastres as plain pounds with two decimals ("1250.00"), for a CSV
 * column a spreadsheet reads as a number. Exact: no float on the way.
 */
export function piastresToPoundsText(amount: Piastres): string {
  assertPiastres(amount);
  const whole = amount / PIASTRES_PER_POUND;
  const rest = amount % PIASTRES_PER_POUND;
  return `${whole}.${rest.toString().padStart(2, "0")}`;
}

/** A time as an ISO string for the CSV, or empty. */
export function isoTime(ms: number | undefined): string {
  return ms === undefined ? "" : new Date(ms).toISOString();
}

/**
 * A checked date range: `from` before `to`, at most MAX_EXPORT_RANGE_MS.
 * Throws a code-only error otherwise.
 */
export function checkExportRange(from: number, to: number): void {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
    throw new Error("BAD_RANGE");
  }
  if (to - from > MAX_EXPORT_RANGE_MS) throw new Error("RANGE_TOO_LONG");
}

/** The search box: an email (lowercased, as stored) or a reference. */
export type AdminSearch =
  | { kind: "email"; email: string }
  | { kind: "reference"; reference: string }
  | { kind: "none" };

/** Reads the search box: anything with `@` is an email, else a reference. */
export function parseAdminSearch(raw: string | undefined): AdminSearch {
  const value = raw?.trim().toLowerCase() ?? "";
  if (!value) return { kind: "none" };
  if (value.includes("@")) return { kind: "email", email: value };
  return { kind: "reference", reference: value };
}

/** Staff's note for a handled alert, trimmed; throws a code when bad. */
export function checkAlertNote(raw: string): string {
  const note = raw.trim();
  if (!note) throw new Error("NOTE_REQUIRED");
  if (note.length > MAX_ALERT_NOTE_CHARS) throw new Error("NOTE_TOO_LONG");
  return note;
}

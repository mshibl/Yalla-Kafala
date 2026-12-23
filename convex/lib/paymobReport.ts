/**
 * Comparing Paymob's exported transactions report with our donations (YKPAY
 * plan item 9). Paymob documents no API that lists every payment, so a
 * payment we have NO row for is found only in the report finance exports
 * from Paymob's dashboard: daily in the first week, monthly after.
 *
 * UNCHECKED: the report's column names, its amount unit and its date format
 * are guesses until a real export exists. All of that lives in
 * REPORT_COLUMNS, REPORT_SUCCESS_VALUES and REPORT_CHILD_TYPES below and
 * nowhere else; fix them there once an export is seen.
 *
 * Plain functions with no Convex imports, so they can be unit-tested.
 */
import type { DonationKind, DonationState } from "./donationRules";
import { poundsToPiastres, type Piastres } from "./money";

/** One field we read from the report. */
export type ReportField =
  | "transactionId"
  | "orderId"
  | "reference"
  | "amount"
  | "success"
  | "type"
  | "createdAt"
  | "integrationId";

/** A header the report may use for a field, and how to read its amount. */
type ColumnAlias = { header: string; unit?: "pounds" | "piastres" };

/**
 * THE column mapping (unchecked). Headers are matched case-insensitively,
 * ignoring spaces, underscores and dashes; the first one present wins.
 */
export const REPORT_COLUMNS: Readonly<Record<ReportField, ColumnAlias[]>> = {
  transactionId: [
    { header: "Transaction ID" },
    { header: "Txn ID" },
    { header: "ID" },
  ],
  orderId: [{ header: "Order ID" }, { header: "Order" }],
  reference: [
    { header: "Merchant Order ID" },
    { header: "Special Reference" },
    { header: "Merchant Reference" },
  ],
  amount: [
    { header: "Amount Cents", unit: "piastres" },
    { header: "Amount", unit: "pounds" },
    { header: "Total Amount", unit: "pounds" },
  ],
  success: [{ header: "Success" }, { header: "Status" }],
  type: [{ header: "Type" }, { header: "Transaction Type" }],
  createdAt: [
    { header: "Created At" },
    { header: "Date" },
    { header: "Creation Date" },
  ],
  integrationId: [{ header: "Integration ID" }, { header: "Integration" }],
};

/** Status or success values that mean the payment went through. */
export const REPORT_SUCCESS_VALUES: readonly string[] = [
  "true",
  "success",
  "successful",
  "succeeded",
  "approved",
  "paid",
];

/** Words in the type column for a refund or void: not a payment. */
export const REPORT_CHILD_TYPES: readonly string[] = ["refund", "void"];

/** The fields that must be present for a comparison to mean anything. */
const REQUIRED_FIELDS: readonly ReportField[] = ["transactionId", "amount"];

/** One successful payment in the report. */
export type ReportPayment = {
  /** 1-based line in the file (the header is line 1). */
  line: number;
  transactionId: string;
  orderId?: string;
  reference?: string;
  amountPiastres: Piastres;
  /** ms since 1970, or undefined when the date can't be read. */
  createdAt?: number;
  integrationId?: number;
};

export type ParsedReport = {
  payments: ReportPayment[];
  /** Fields the mapping found no column for (required ones fail the parse). */
  missingFields: ReportField[];
  /** Rows left out: not successful, a refund or void, or unreadable. */
  skipped: { notSuccessful: number; refundOrVoid: number; unreadable: number };
};

export class ReportError extends Error {
  constructor(readonly code: "REPORT_EMPTY" | "REPORT_MISSING_COLUMNS") {
    super(code);
  }
}

/** Splits CSV text into rows of cells: quotes, doubled quotes, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
}

function headerKey(header: string): string {
  return header.toLowerCase().replace(/[\s_-]+/g, "");
}

/** Pounds as written in the report ("1,250.00", "EGP 100") to piastres. */
function readPounds(value: string): Piastres | undefined {
  const cleaned = value.replace(/[^\d.]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return undefined;
  try {
    return poundsToPiastres(Number(cleaned));
  } catch {
    return undefined;
  }
}

function readPiastres(value: string): Piastres | undefined {
  const cleaned = value.replace(/[\s,]/g, "");
  return /^\d{1,18}$/.test(cleaned) ? BigInt(cleaned) : undefined;
}

function readId(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && /^\d{1,20}$/.test(trimmed) ? trimmed : undefined;
}

/** Reads the report's successful payments through REPORT_COLUMNS. */
export function parseReport(text: string): ParsedReport {
  const rows = parseCsv(text);
  const header = rows[0];
  if (!header) throw new ReportError("REPORT_EMPTY");
  const keys = header.map(headerKey);

  const column: Partial<Record<ReportField, { index: number } & ColumnAlias>> =
    {};
  const missingFields: ReportField[] = [];
  for (const field of Object.keys(REPORT_COLUMNS) as ReportField[]) {
    const alias = REPORT_COLUMNS[field].find((candidate) =>
      keys.includes(headerKey(candidate.header)),
    );
    if (alias) {
      column[field] = {
        ...alias,
        index: keys.indexOf(headerKey(alias.header)),
      };
    } else missingFields.push(field);
  }
  if (REQUIRED_FIELDS.some((field) => missingFields.includes(field))) {
    throw new ReportError("REPORT_MISSING_COLUMNS");
  }

  const cell = (cells: string[], field: ReportField): string | undefined => {
    const found = column[field];
    return found ? cells[found.index]?.trim() : undefined;
  };

  const payments: ReportPayment[] = [];
  const skipped = { notSuccessful: 0, refundOrVoid: 0, unreadable: 0 };
  rows.slice(1).forEach((cells, index) => {
    const success = cell(cells, "success");
    if (
      success !== undefined &&
      !REPORT_SUCCESS_VALUES.includes(success.toLowerCase())
    ) {
      skipped.notSuccessful += 1;
      return;
    }
    const type = cell(cells, "type")?.toLowerCase() ?? "";
    if (REPORT_CHILD_TYPES.some((word) => type.includes(word))) {
      skipped.refundOrVoid += 1;
      return;
    }
    const transactionId = readId(cell(cells, "transactionId"));
    const rawAmount = cell(cells, "amount") ?? "";
    const amountPiastres =
      column.amount?.unit === "piastres"
        ? readPiastres(rawAmount)
        : readPounds(rawAmount);
    if (!transactionId || amountPiastres === undefined) {
      skipped.unreadable += 1;
      return;
    }
    const payment: ReportPayment = {
      line: index + 2,
      transactionId,
      amountPiastres,
    };
    const orderId = readId(cell(cells, "orderId"));
    if (orderId) payment.orderId = orderId;
    const reference = cell(cells, "reference");
    if (reference) payment.reference = reference.toLowerCase();
    const created = Date.parse(cell(cells, "createdAt") ?? "");
    if (Number.isFinite(created)) payment.createdAt = created;
    const integrationId = readId(cell(cells, "integrationId"));
    if (integrationId) payment.integrationId = Number(integrationId);
    payments.push(payment);
  });
  return { payments, missingFields, skipped };
}

/** One of our donations that took money. */
export type OurPayment = {
  donationId: string;
  reference: string;
  paymobTransactionId?: string;
  amountPiastres: Piastres;
  state: DonationState;
  kind: DonationKind;
  /** When we recorded it paid (else made), ms since 1970. */
  paidAt: number;
};

export type Totals = { count: number; totalPiastres: Piastres };

export type ReportComparison = {
  report: Totals;
  ours: Totals;
  /** In the report, in the range, with no row of ours. */
  missingHere: ReportPayment[];
  missingHereTotals: Totals;
  /** Ours, in the range, that the report doesn't have. */
  missingAtPaymob: OurPayment[];
  missingAtPaymobTotals: Totals;
  /** Matched, but the amounts differ. */
  amountDiffers: { report: ReportPayment; ours: OurPayment }[];
};

function totals(amounts: Piastres[]): Totals {
  return {
    count: amounts.length,
    totalPiastres: amounts.reduce((sum, amount) => sum + amount, 0n),
  };
}

/**
 * Compares the report's payments with ours in [from, to). Both sides may
 * hold rows from around the range (`oursNearby`, `report` as exported), so
 * a payment recorded on the other side of midnight still matches; only the
 * rows inside the range are listed as missing. A report row matches ours by
 * Paymob's transaction ID, else by our reference when that donation has no
 * transaction matched yet.
 */
export function compareReport(
  report: readonly ReportPayment[],
  oursNearby: readonly OurPayment[],
  range: { from: number; to: number },
): ReportComparison {
  const inRange = (time: number | undefined) =>
    time === undefined || (time >= range.from && time < range.to);

  const byTransaction = new Map<string, OurPayment>();
  const byReference = new Map<string, OurPayment>();
  for (const row of oursNearby) {
    if (row.paymobTransactionId) {
      byTransaction.set(row.paymobTransactionId, row);
    }
    byReference.set(row.reference.toLowerCase(), row);
  }

  const matchedOurs = new Set<string>();
  const missingHere: ReportPayment[] = [];
  const amountDiffers: ReportComparison["amountDiffers"] = [];
  const reportInRange: Piastres[] = [];
  for (const payment of report) {
    const counted = inRange(payment.createdAt);
    if (counted) reportInRange.push(payment.amountPiastres);
    let ours = byTransaction.get(payment.transactionId);
    if (!ours && payment.reference) {
      const candidate = byReference.get(payment.reference);
      if (
        candidate &&
        !matchedOurs.has(candidate.donationId) &&
        (candidate.paymobTransactionId === undefined ||
          candidate.paymobTransactionId === payment.transactionId)
      ) {
        ours = candidate;
      }
    }
    if (!ours) {
      if (counted) missingHere.push(payment);
      continue;
    }
    matchedOurs.add(ours.donationId);
    if (ours.amountPiastres !== payment.amountPiastres && counted) {
      amountDiffers.push({ report: payment, ours });
    }
  }

  const oursInRange = oursNearby.filter((row) => inRange(row.paidAt));
  const missingAtPaymob = oursInRange.filter(
    (row) => !matchedOurs.has(row.donationId),
  );

  return {
    report: totals(reportInRange),
    ours: totals(oursInRange.map((row) => row.amountPiastres)),
    missingHere,
    missingHereTotals: totals(missingHere.map((row) => row.amountPiastres)),
    missingAtPaymob,
    missingAtPaymobTotals: totals(
      missingAtPaymob.map((row) => row.amountPiastres),
    ),
    amountDiffers,
  };
}

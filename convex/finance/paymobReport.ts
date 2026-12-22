import { ConvexError, v } from "convex/values";
import { query } from "../_generated/server";
import { modeIntegrationIds } from "../donations/applyTransaction";
import { donationSettings } from "../donations/settings";
import {
  donationKindValidator,
  donationStateValidator,
} from "../donations/validators";
import { DONATION_PAID_STATES } from "../lib/donationRules";
import { requireFinance } from "../lib/finance";
import {
  compareReport,
  type OurPayment,
  parseReport,
  ReportError,
  type ReportPayment,
} from "../lib/paymobReport";

// The finance-only comparison with Paymob's exported report (YKPAY plan
// item 9). Finance pastes or uploads the transactions report exported from
// Paymob's dashboard for a date range; this lists the payments we have no
// row for and our rows Paymob doesn't have, with counts and totals in
// piastres. The report's column mapping (unchecked) is in
// convex/lib/paymobReport.ts only. Reads only: nothing is written, and the
// report itself is never stored or logged. Lists carry IDs, references and
// amounts, never donor details. No admin screen calls it yet: the donation
// admin pages (plan item 17, YKPAY-21) left it out of their scope.

/** The report text we accept, at most (Convex limits a call's arguments). */
const MAX_REPORT_CHARS = 4_000_000;
/** The longest range compared in one go: a month, with room. */
const MAX_RANGE_MS = 62 * 24 * 60 * 60 * 1000;
/** Our rows this far either side of the range still match report rows. */
const MATCH_PAD_MS = 2 * 24 * 60 * 60 * 1000;
/** Our rows read at most (paid ones in the padded range). */
const OUR_ROWS_LIMIT = 15_000;
/** Each list returns at most this many rows; counts and totals are full. */
const LIST_LIMIT = 500;

const totalsValidator = v.object({
  count: v.number(),
  totalPiastres: v.int64(),
});

const reportPaymentValidator = v.object({
  line: v.number(),
  transactionId: v.string(),
  orderId: v.optional(v.string()),
  reference: v.optional(v.string()),
  amountPiastres: v.int64(),
  createdAt: v.optional(v.number()),
  integrationId: v.optional(v.number()),
});

const ourPaymentValidator = v.object({
  donationId: v.string(),
  reference: v.string(),
  paymobTransactionId: v.optional(v.string()),
  amountPiastres: v.int64(),
  state: donationStateValidator,
  kind: donationKindValidator,
  paidAt: v.number(),
});

/**
 * Compares Paymob's report (CSV text) with this mode's paid donations in
 * [from, to), ms since 1970. Throws a ConvexError with a code on a report
 * it can't read: REPORT_TOO_LARGE, REPORT_EMPTY, REPORT_MISSING_COLUMNS,
 * BAD_RANGE or DONATIONS_UNAVAILABLE.
 */
export const compareWithPaymobReport = query({
  args: { csv: v.string(), from: v.number(), to: v.number() },
  returns: v.object({
    report: totalsValidator,
    ours: totalsValidator,
    missingHere: v.array(reportPaymentValidator),
    missingHereTotals: totalsValidator,
    missingAtPaymob: v.array(ourPaymentValidator),
    missingAtPaymobTotals: totalsValidator,
    amountDiffers: v.array(
      v.object({ report: reportPaymentValidator, ours: ourPaymentValidator }),
    ),
    /** Report rows of another mode's integration, left out (R7). */
    otherModeRows: v.number(),
    missingFields: v.array(v.string()),
    skipped: v.object({
      notSuccessful: v.number(),
      refundOrVoid: v.number(),
      unreadable: v.number(),
    }),
    /** False when a list was cut at LIST_LIMIT or our rows at their limit. */
    complete: v.boolean(),
  }),
  handler: async (ctx, { csv, from, to }) => {
    await requireFinance(ctx);
    if (csv.length > MAX_REPORT_CHARS) {
      throw new ConvexError("REPORT_TOO_LARGE");
    }
    if (!(from < to) || to - from > MAX_RANGE_MS) {
      throw new ConvexError("BAD_RANGE");
    }
    const settings = donationSettings();
    if (!settings.available) throw new ConvexError("DONATIONS_UNAVAILABLE");
    const mode = settings.mode;

    let parsed;
    try {
      parsed = parseReport(csv);
    } catch (error) {
      if (error instanceof ReportError) throw new ConvexError(error.code);
      throw error;
    }

    // Test and live never mix (R7): when the report names integrations,
    // only this mode's count.
    const ours = modeIntegrationIds(settings);
    const reportRows: ReportPayment[] = parsed.payments.filter(
      (payment) =>
        payment.integrationId === undefined || ours.has(payment.integrationId),
    );
    const otherModeRows = parsed.payments.length - reportRows.length;

    const rows = await ctx.db
      .query("donations")
      .withIndex("by_created", (q) =>
        q
          .gte("createdAt", from - MATCH_PAD_MS)
          .lt("createdAt", to + MATCH_PAD_MS),
      )
      .take(OUR_ROWS_LIMIT);
    const oursNearby: OurPayment[] = rows
      .filter(
        (row) => row.mode === mode && DONATION_PAID_STATES.includes(row.state),
      )
      .map((row) => ({
        donationId: row._id,
        reference: row.reference,
        paymobTransactionId: row.paymobTransactionId,
        amountPiastres: row.amountPiastres,
        state: row.state,
        kind: row.kind,
        paidAt: row.paidAt ?? row.createdAt,
      }));

    const result = compareReport(reportRows, oursNearby, { from, to });
    const complete =
      rows.length < OUR_ROWS_LIMIT &&
      result.missingHere.length <= LIST_LIMIT &&
      result.missingAtPaymob.length <= LIST_LIMIT &&
      result.amountDiffers.length <= LIST_LIMIT;
    return {
      ...result,
      missingHere: result.missingHere.slice(0, LIST_LIMIT),
      missingAtPaymob: result.missingAtPaymob.slice(0, LIST_LIMIT),
      amountDiffers: result.amountDiffers.slice(0, LIST_LIMIT),
      otherModeRows,
      missingFields: parsed.missingFields,
      skipped: parsed.skipped,
      complete,
    };
  },
});

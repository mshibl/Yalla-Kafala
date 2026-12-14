/**
 * The bug reporter's last word before a report leaves the browser
 * (`beforeSend`), on top of its own masking and redaction:
 *
 * - every denied field (a visitor's name, email, phone or address, as typed
 *   into the contact, newsletter, volunteer and donation forms), at any depth
 *   of the context and metadata, becomes `[Filtered]`;
 * - page URLs and navigation breadcrumbs lose their query and fragment;
 * - a click breadcrumb keeps the element, never its text.
 *
 * Typed structurally, so it needs nothing from the reporter package.
 */

/** The parts of a bug report this reads; everything else passes through. */
export type BugReportLike = {
  attachments?: readonly unknown[];
  context: {
    page?: { url?: string; referrer?: string };
    console?: readonly unknown[];
    breadcrumbs?: readonly { type: string; message: string; data?: unknown }[];
    metadata?: object;
  };
};

export const FILTERED = "[Filtered]";

/**
 * Field names that never leave the browser in a report. Not `name` or
 * `message`: the report format itself uses those (error names, console lines,
 * the browser's name), and filtering them would empty every report.
 */
export const DENIED_FIELDS: readonly string[] = [
  "firstName",
  "lastName",
  "fullName",
  "email",
  "emailAddress",
  "phone",
  "phoneNumber",
  "whatsapp",
  "address",
];

const DENIED_LOWER = new Set(DENIED_FIELDS.map((f) => f.toLowerCase()));

/** `url` without its query and fragment. */
export function stripQuery(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

/** A copy of `value` with every denied field, at any depth, replaced by `[Filtered]`. */
export function scrubDenied<T>(value: T, depth = 0): T {
  if (depth > 12 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value))
    return value.map((v) => scrubDenied(v, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = DENIED_LOWER.has(k.toLowerCase())
      ? FILTERED
      : scrubDenied(v, depth + 1);
  }
  return out as T;
}

/** The scrubbed copy of `report`. */
export function scrubBugReport<R extends BugReportLike>(report: R): R {
  const context = scrubDenied(report.context);
  const page = context.page && {
    ...context.page,
    ...(context.page.url !== undefined && {
      url: stripQuery(context.page.url),
    }),
    ...(context.page.referrer !== undefined && {
      referrer: stripQuery(context.page.referrer),
    }),
  };
  const breadcrumbs = context.breadcrumbs?.map((b) => {
    if (b.type === "click")
      return { ...b, message: b.message.replace(/\s+"[\s\S]*$/, "") };
    if (b.type === "navigation")
      return { ...b, message: stripQuery(b.message), data: undefined };
    return b;
  });
  return {
    ...report,
    context: {
      ...context,
      ...(page && { page }),
      ...(breadcrumbs && { breadcrumbs }),
    },
  } as R;
}

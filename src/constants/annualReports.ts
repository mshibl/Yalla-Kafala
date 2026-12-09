export type AnnualReport = {
  /** The period the report covers, shown as written, e.g. "2024–25". */
  period: string;
  /** The PDF, under public/. */
  href: string;
};

/** Yalla Kafala's annual reports, newest first. */
export const ANNUAL_REPORTS: AnnualReport[] = [
  { period: "2024–25", href: "/docs/yk-annual-report-24-25.pdf" },
];

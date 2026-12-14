/**
 * The bug reporter's settings, read on the server. The app key and the
 * tracker's ingest URL live here in the code, not in environment variables.
 * The key is public by design: it ships in the browser bundle, and the
 * tracker only accepts it from the origins registered for the app
 * (yallakafala.org, www., eg., us. and localhost:3000).
 */
export type BugReporterSettings = {
  appKey: string;
  endpoint: string;
  environment: string;
  commitSha?: string;
  repo: string;
};

type Raw = Record<string, string | undefined>;

/** Public app key of "Yalla Kafala" (prefix YK) in the client portal's bug tracker. */
export const BUG_REPORTER_KEY = "pk_live_e79d81a50cf28e7081ae0d9b2b900d60";
/** The client portal's ingest URL. */
export const BUG_REPORTER_ENDPOINT = "https://clients.itsraafat.com/api/bugs";
export const BUG_REPORTER_REPO = "mshibl/Yalla-Kafala";

const ENVIRONMENTS: Record<string, string> = {
  production: "production",
  preview: "preview",
  development: "development",
  test: "test",
};

export function bugReporterSettings(raw: Raw): BugReporterSettings {
  const environment =
    ENVIRONMENTS[raw.VERCEL_ENV ?? ""] ??
    ENVIRONMENTS[raw.NODE_ENV ?? ""] ??
    "development";
  const commitSha =
    raw.VERCEL_GIT_COMMIT_SHA || raw.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA;
  return {
    appKey: BUG_REPORTER_KEY,
    endpoint: BUG_REPORTER_ENDPOINT,
    environment,
    ...(commitSha && { commitSha }),
    repo: BUG_REPORTER_REPO,
  };
}

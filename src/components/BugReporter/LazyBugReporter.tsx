"use client";

import dynamic from "next/dynamic";
import type { BugReporterProps } from "./BugReporter";

// Loaded after hydration, so the reporter stays out of every route's
// first-load JS. Layouts render this only when the reporter is configured
// (lib/bug-reporter/settings).
const BugReporter = dynamic(() => import("./BugReporter"), { ssr: false });

export function LazyBugReporter(props: BugReporterProps) {
  return <BugReporter {...props} />;
}

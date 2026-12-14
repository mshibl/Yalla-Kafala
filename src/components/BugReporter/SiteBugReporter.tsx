import { bugReporterSettings } from "@/lib/bug-reporter/settings";
import { LazyBugReporter } from "./LazyBugReporter";

/**
 * The bug reporter. The public site passes `showButton={false}` (Cmd/Ctrl+B
 * only, no button for visitors); the admin pages show the button.
 */
export function SiteBugReporter({ showButton }: { showButton: boolean }) {
  return (
    <LazyBugReporter
      {...bugReporterSettings(process.env)}
      showButton={showButton}
    />
  );
}

"use client";

import { useEffect } from "react";
import { BugReporterProvider, useBugReporter } from "bug-reporter/react";
import type { BugReporterSettings } from "@/lib/bug-reporter/settings";
import { scrubBugReport } from "@/lib/bug-reporter/scrub";

export type BugReporterProps = BugReporterSettings & {
  /** Show the compact "Report a bug" button. Without it, only Cmd/Ctrl+B opens the reporter. */
  showButton: boolean;
};

/**
 * The bug reporter on every page, plus a compact "Report a bug" button where
 * `showButton` is set (the admin pages). Cmd+B on a Mac, Ctrl+B elsewhere,
 * opens it (see `ReporterShortcut`). The screenshot masks every input, the
 * Clerk account button and everything marked `data-bug-mask`;
 * `scrubBugReport` then drops denied fields, URL queries and click text. It
 * follows `<html lang dir>` (English, Arabic right to left).
 */
export default function BugReporter({
  showButton,
  ...settings
}: BugReporterProps) {
  return (
    <BugReporterProvider
      {...settings}
      launcher={showButton ? { compact: true } : false}
      // The SDK's own shortcut fires inside text fields too, which would take
      // Cmd/Ctrl+B (bold) away from the admin editor. `ReporterShortcut` does it instead.
      shortcut={false}
      privacy={{
        maskAllInputs: true,
        maskSelectors: [".cl-userButtonBox", ".cl-userButtonPopoverCard"],
      }}
      beforeSend={(payload) => scrubBugReport(payload)}
    >
      <ReporterShortcut />
    </BugReporterProvider>
  );
}

/** True when the key goes to something you type in, where Cmd/Ctrl+B means bold. */
function isTyping(event: KeyboardEvent): boolean {
  // composedPath()[0] is the real target, also inside the reporter's own shadow DOM.
  const target = event.composedPath()[0];
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/**
 * Cmd+B on a Mac, Ctrl+B elsewhere, opens the reporter, except while typing
 * in a field or the rich-text editor, where the key keeps its usual meaning
 * (bold). Matches the physical B key, so it works on Arabic layouts too.
 */
function ReporterShortcut() {
  const { open } = useBugReporter();

  useEffect(() => {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = isMac ? event.metaKey : event.ctrlKey;
      const otherMod = isMac ? event.ctrlKey : event.metaKey;
      if (
        event.code !== "KeyB" ||
        !mod ||
        otherMod ||
        event.shiftKey ||
        event.altKey ||
        event.repeat ||
        isTyping(event)
      ) {
        return;
      }
      event.preventDefault();
      open();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return null;
}

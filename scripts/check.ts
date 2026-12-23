/**
 * `pnpm check:ticket`, `pnpm check:dev` and `pnpm check:main [--failed]
 * [--skip-e2e]`. The tiers are described in scripts/lib/checks.ts; when to
 * run each is in the owner's ~/.claude/CLAUDE.md.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type CheckState,
  type FailedTest,
  type Step,
  type StepName,
  STATE_FILE,
  VITEST_REPORT,
  checkEnv,
  failedSteps,
  failedTestsFromReport,
  parseArgs,
  tierSteps,
} from "./lib/checks";
import { ROOT } from "./lib/paths";

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function hasE2eScript(): boolean {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    scripts?: Record<string, string>;
  };
  return Boolean(pkg.scripts?.["test:e2e"]);
}

function runStep(step: Step): boolean {
  process.stdout.write(
    `\n▶ ${step.name}: ${step.cmd} ${step.args.join(" ")}\n`,
  );
  const result = spawnSync(step.cmd, step.args, {
    cwd: ROOT,
    stdio: "inherit",
    env: checkEnv(process.env),
  });
  return result.status === 0;
}

function readState(): CheckState {
  const file = join(ROOT, STATE_FILE);
  if (!existsSync(file)) {
    fail("No failures recorded: run `pnpm check:main` in full first.");
  }
  return JSON.parse(readFileSync(file, "utf8")) as CheckState;
}

function writeState(state: CheckState): void {
  const file = join(ROOT, STATE_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(state, null, 2) + "\n");
}

function readVitestFailures(): FailedTest[] | undefined {
  try {
    return failedTestsFromReport(
      JSON.parse(readFileSync(join(ROOT, VITEST_REPORT), "utf8")) as Parameters<
        typeof failedTestsFromReport
      >[0],
    );
  } catch {
    return undefined;
  }
}

function main(): void {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (e) {
    fail((e as Error).message);
  }
  const { tier, options } = parsed;
  const hasE2e = hasE2eScript();

  if (tier === "main" && options.failed) {
    const state = readState();
    const steps = failedSteps(state, { skipE2e: options.skipE2e, hasE2e });
    if (steps.length === 0) {
      process.stdout.write("Nothing failed last time.\n");
      return;
    }
    const stillFailing = new Set<StepName>();
    const testsStillFailing: FailedTest[] = [];
    const tests = state.failedTests ?? [];
    let testIndex = 0;
    for (const step of steps) {
      const ok = runStep(step);
      const isSingleTest = step.name === "unit" && state.failedTests;
      if (isSingleTest) {
        const test = tests[testIndex++];
        if (!ok && test) testsStillFailing.push(test);
      }
      if (!ok) stillFailing.add(step.name);
    }
    // A skipped e2e step stays recorded as failing.
    if (options.skipE2e && state.failedSteps.includes("e2e")) {
      stillFailing.add("e2e");
    }
    writeState({
      failedSteps: [...stillFailing],
      ...(state.failedTests && stillFailing.has("unit")
        ? { failedTests: testsStillFailing }
        : {}),
    });
    if (stillFailing.size > 0) {
      fail(`\nStill failing: ${[...stillFailing].join(", ")}`);
    }
    process.stdout.write("\nEverything that failed now passes.\n");
    return;
  }

  const steps = tierSteps(tier, { skipE2e: options.skipE2e, hasE2e });
  if (
    steps.some((s) => s.name === "build") &&
    !process.env.NEXT_PUBLIC_CONVEX_URL
  ) {
    fail(
      "NEXT_PUBLIC_CONVEX_URL is not set: the build needs a Convex backend that answers (a test backend, never the live one).",
    );
  }
  const failed: StepName[] = [];
  for (const step of steps) {
    if (!runStep(step)) failed.push(step.name);
  }
  if (tier === "main") {
    // No named failures (a crash, an unhandled error) re-runs the whole step.
    const named = failed.includes("unit") ? readVitestFailures() : undefined;
    const failedTests = named && named.length > 0 ? named : undefined;
    writeState({
      failedSteps: failed,
      ...(failedTests ? { failedTests } : {}),
    });
    if (options.skipE2e && hasE2e) {
      process.stdout.write("\nEnd-to-end tests skipped (--skip-e2e).\n");
    }
  }
  if (failed.length > 0) fail(`\ncheck:${tier} failed: ${failed.join(", ")}`);
  process.stdout.write(`\ncheck:${tier} passed.\n`);
}

main();

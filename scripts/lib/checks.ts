/**
 * The three check tiers (`pnpm check:ticket`, `check:dev`, `check:main`), as
 * plain data and pure helpers, so scripts/check.ts stays a thin runner.
 *
 * - ticket: format, lint, typecheck. No tests.
 * - dev: the same, plus the build.
 * - main: the same, plus the unit tests and, unless `--skip-e2e`, the
 *   end-to-end tests (`pnpm test:e2e`, when the repo has one). Run once in
 *   full; `--failed` then re-runs only what failed last time, each failing
 *   test alone.
 *
 * Every step runs with SKIP_ENV_VALIDATION=1, so the checks work in a worktree
 * with no .env.local. NEXT_PUBLIC_CONVEX_URL is passed through untouched: the
 * caller (kb) points the build at a test backend; it is never defaulted here.
 */

export const TIERS = ["ticket", "dev", "main"] as const;
export type Tier = (typeof TIERS)[number];

export type StepName =
  | "format"
  | "lint"
  | "typecheck"
  | "build"
  | "unit"
  | "node-tests"
  | "e2e";

export type Step = { name: StepName; cmd: string; args: string[] };

/** Where `check:main` remembers what failed, for `--failed`. Git-ignored. */
export const STATE_FILE = ".check-main/last.json";
/** Vitest's JSON report from the last full `check:main`. */
export const VITEST_REPORT = ".check-main/vitest.json";

export type CheckOptions = {
  failed: boolean;
  skipE2e: boolean;
};

export function parseArgs(argv: readonly string[]): {
  tier: Tier;
  options: CheckOptions;
} {
  const [tierArg, ...rest] = argv;
  if (!(TIERS as readonly string[]).includes(tierArg ?? "")) {
    throw new Error(
      `Unknown check tier "${tierArg ?? ""}": use ticket, dev or main.`,
    );
  }
  const tier = tierArg as Tier;
  const options: CheckOptions = { failed: false, skipE2e: false };
  for (const arg of rest) {
    if (arg === "--") continue;
    if (arg === "--failed") options.failed = true;
    else if (arg === "--skip-e2e") options.skipE2e = true;
    else throw new Error(`Unknown option "${arg}".`);
  }
  if (tier !== "main" && (options.failed || options.skipE2e)) {
    throw new Error("--failed and --skip-e2e apply to check:main only.");
  }
  return { tier, options };
}

/** The steps a full run of a tier takes, in order. */
export function tierSteps(
  tier: Tier,
  opts: { skipE2e: boolean; hasE2e: boolean },
): Step[] {
  const steps: Step[] = [
    { name: "format", cmd: "pnpm", args: ["-s", "format:check"] },
    { name: "lint", cmd: "pnpm", args: ["-s", "lint"] },
    { name: "typecheck", cmd: "pnpm", args: ["-s", "typecheck"] },
  ];
  if (tier === "ticket") return steps;
  steps.push({ name: "build", cmd: "pnpm", args: ["-s", "build"] });
  if (tier === "dev") return steps;
  steps.push(
    {
      name: "unit",
      cmd: "pnpm",
      args: [
        "exec",
        "vitest",
        "run",
        "--reporter=default",
        "--reporter=json",
        `--outputFile.json=${VITEST_REPORT}`,
      ],
    },
    { name: "node-tests", cmd: "pnpm", args: ["-s", "test:scripts"] },
  );
  if (opts.hasE2e && !opts.skipE2e) {
    steps.push({ name: "e2e", cmd: "pnpm", args: ["-s", "test:e2e"] });
  }
  return steps;
}

/** One failed Vitest test: its file and full name. */
export type FailedTest = { file: string; fullName: string };

/** What the last `check:main` left failing. */
export type CheckState = {
  failedSteps: StepName[];
  /** Set when the unit step failed and its report named the tests. */
  failedTests?: FailedTest[];
};

type VitestReport = {
  testResults?: {
    name?: string;
    status?: string;
    assertionResults?: { fullName?: string; status?: string }[];
  }[];
};

/**
 * The failed tests in a Vitest JSON report. Undefined when the report can't
 * say (a file that failed to load has no test results): then the whole unit
 * step is re-run.
 */
export function failedTestsFromReport(
  report: VitestReport,
): FailedTest[] | undefined {
  const failed: FailedTest[] = [];
  for (const file of report.testResults ?? []) {
    const tests = (file.assertionResults ?? []).filter(
      (t) => t.status === "failed",
    );
    if (file.status === "failed" && tests.length === 0) return undefined;
    for (const t of tests) {
      if (!file.name || !t.fullName) return undefined;
      failed.push({ file: file.name, fullName: t.fullName });
    }
  }
  return failed;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The command that re-runs one failed Vitest test alone. */
export function rerunTestStep(test: FailedTest): Step {
  return {
    name: "unit",
    cmd: "pnpm",
    args: [
      "exec",
      "vitest",
      "run",
      test.file,
      "-t",
      `^${escapeRegExp(test.fullName)}$`,
    ],
  };
}

/** The steps `check:main --failed` runs: only what failed last time. */
export function failedSteps(
  state: CheckState,
  opts: { skipE2e: boolean; hasE2e: boolean },
): Step[] {
  const full = tierSteps("main", { skipE2e: false, hasE2e: opts.hasE2e });
  const steps: Step[] = [];
  for (const name of state.failedSteps) {
    if (name === "e2e") {
      if (opts.skipE2e) continue;
      steps.push({
        name: "e2e",
        cmd: "pnpm",
        args: ["-s", "test:e2e", "--last-failed"],
      });
      continue;
    }
    if (name === "unit" && state.failedTests) {
      steps.push(...state.failedTests.map(rerunTestStep));
      continue;
    }
    const step = full.find((s) => s.name === name);
    if (step) steps.push(step);
  }
  return steps;
}

/** The environment every step runs with. */
export function checkEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, SKIP_ENV_VALIDATION: "1" };
}

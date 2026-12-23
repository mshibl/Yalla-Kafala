/**
 * `pnpm paymob:simulate <command>`: plays what Paymob does on its own
 * against the fake Paymob on the local Convex backend (YKPAY-8). Needs
 * PAYMOB_MODE=fake on that backend; every function it runs refuses
 * otherwise, and the live deployment refuses fake mode. It never calls
 * Paymob and never prints a key or a callback body. The full list, with
 * what each command proves, is in convex/paymob/README.md.
 *
 *   checkout --amount <EGP> [--monthly] [--return <url>]
 *       a new reference and its fake checkout page (open it and pay)
 *   pay --reference <ref> [--declined | --left] [--wallet]
 *       the checkout's outcome without the page
 *   renew (--reference <ref> | --subscription <id>) [--subscription-only]
 *   renew-fails (--reference <ref> | --subscription <id>) [--subscription-only]
 *       a monthly renewal, paid or declined, and its callbacks
 *   refund (--reference <ref> | --transaction <id>) [--amount <EGP>]
 *       a refund made in Paymob's dashboard (all that is left by default)
 *   cancel (--reference <ref> | --subscription <id>)
 *       a monthly gift cancelled in Paymob's dashboard
 *   suspend | resume (--reference <ref> | --subscription <id>)
 *       a monthly gift suspended or resumed in Paymob's dashboard
 *   stranger [--amount <EGP>]
 *       a subscription on our plan that no gift knows, with no callback
 *   check-subscriptions         runs the daily monthly check now
 *   lose [--count <n>]          the next n callbacks are never sent
 *   delay --seconds <s> [--count <n>]   the next n arrive s seconds late
 *   hold [--count <n>]          the next n wait for `release`
 *   release [--reverse]         sends held callbacks, newest first with
 *                               --reverse (out of order)
 *   send                        back to sending every callback at once
 *   repeat --callback <id> [--times <n>]   sends a callback again
 *   fail-next-call --code <CODE> [--method <name>] [--after-effect]
 *       the client's next call fails (after acting, with --after-effect)
 *   bad-signature (--reference <ref> | --transaction <id>)
 *       a callback signed with the wrong secret; prints the route's status
 *   callbacks [--limit <n>]     recent callbacks and their delivery
 *   calls [--limit <n>]         recent client calls
 *   state [--limit <n>]         recent checkouts, transactions, subscriptions
 *
 *   --dry-run   print the Convex function and arguments, run nothing
 *
 * Only ever the local backend: it refuses a CONVEX_DEPLOYMENT that isn't
 * local or anonymous.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ROOT } from "./lib/paths";

const COMMANDS = [
  "checkout",
  "pay",
  "renew",
  "renew-fails",
  "refund",
  "cancel",
  "suspend",
  "resume",
  "stranger",
  "check-subscriptions",
  "lose",
  "delay",
  "hold",
  "release",
  "send",
  "repeat",
  "fail-next-call",
  "bad-signature",
  "callbacks",
  "calls",
  "state",
] as const;
type Command = (typeof COMMANDS)[number];

const ERROR_CODES = [
  "TEMPORARY",
  "REJECTED",
  "NOT_FOUND",
  "UNAUTHORIZED",
  "BAD_RESPONSE",
  "BAD_ID",
  "NOT_OURS",
];

function usage(problem?: string): never {
  if (problem) console.error(problem);
  console.error(
    `usage: pnpm paymob:simulate <${COMMANDS.join("|")}> [flags]; see convex/paymob/README.md`,
  );
  process.exit(2);
}

/** KEY=value lines of a dotenv file, quotes stripped; {} when it's missing. */
function readEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return out;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!.replace(/^(["'])(.*)\1$/, "$2");
  }
  return out;
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    amount: { type: "string" },
    monthly: { type: "boolean", default: false },
    return: { type: "string" },
    reference: { type: "string" },
    subscription: { type: "string" },
    transaction: { type: "string" },
    declined: { type: "boolean", default: false },
    left: { type: "boolean", default: false },
    wallet: { type: "boolean", default: false },
    "subscription-only": { type: "boolean", default: false },
    count: { type: "string" },
    seconds: { type: "string" },
    reverse: { type: "boolean", default: false },
    callback: { type: "string" },
    times: { type: "string" },
    code: { type: "string" },
    method: { type: "string" },
    "after-effect": { type: "boolean", default: false },
    limit: { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});

const command = positionals[0] as Command | undefined;
if (!command || !COMMANDS.includes(command)) {
  usage(command ? `unknown command: ${command}` : undefined);
}

// The local backend only: never a cloud deployment, and so never live.
const envFile = readEnvFile(join(ROOT, ".env.local"));
const deployment =
  process.env.CONVEX_DEPLOYMENT ?? envFile.CONVEX_DEPLOYMENT ?? "";
if (!/^(local|anonymous):/.test(deployment)) {
  usage(
    "CONVEX_DEPLOYMENT isn't a local or anonymous deployment; the simulator only talks to the local backend.",
  );
}

/** Pounds as typed (at most two decimals) to whole piastres. */
function piastres(flag: string | undefined, name: string): number {
  if (flag === undefined) usage(`--${name} is needed`);
  if (!/^\d+(\.\d{1,2})?$/.test(flag)) {
    usage(`--${name} must be pounds with at most two decimals`);
  }
  const [whole, part = ""] = flag.split(".");
  const amount = Number(whole) * 100 + Number(part.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    usage(`--${name} is out of range`);
  }
  return amount;
}

function count(flag: string | undefined, name: string): number | undefined {
  if (flag === undefined) return undefined;
  const n = Number(flag);
  if (!Number.isSafeInteger(n) || n < 1) {
    usage(`--${name} must be a whole number above 0`);
  }
  return n;
}

/** The donation a command acts on: a reference or an ID. */
function target(
  idFlag: "subscription" | "transaction",
): Record<string, string> {
  if (values.reference) return { reference: values.reference };
  const id = values[idFlag];
  if (id) {
    return idFlag === "subscription"
      ? { subscriptionId: id }
      : { transactionId: id };
  }
  usage(`--reference or --${idFlag} is needed`);
}

function plan(): [string, Record<string, unknown>] {
  switch (command) {
    case "checkout":
      return [
        "paymob/simulate:checkout",
        {
          amountPiastres: piastres(values.amount, "amount"),
          monthly: values.monthly,
          ...(values.return ? { redirectionUrl: values.return } : {}),
        },
      ];
    case "pay":
      if (!values.reference) usage("--reference is needed");
      return [
        "paymob/simulate:pay",
        {
          reference: values.reference,
          outcome: values.left ? "left" : values.declined ? "declined" : "paid",
          method: values.wallet ? "wallet" : "card",
        },
      ];
    case "renew":
    case "renew-fails":
      return [
        "paymob/simulate:renew",
        {
          ...target("subscription"),
          decline: command === "renew-fails",
          subscriptionOnly: values["subscription-only"],
        },
      ];
    case "refund":
      return [
        "paymob/simulate:refund",
        {
          ...target("transaction"),
          ...(values.amount
            ? { amountPiastres: piastres(values.amount, "amount") }
            : {}),
        },
      ];
    case "cancel":
      return ["paymob/simulate:cancel", target("subscription")];
    case "suspend":
    case "resume":
      return [
        "paymob/simulate:suspend",
        { ...target("subscription"), resume: command === "resume" },
      ];
    case "stranger":
      return [
        "paymob/simulate:stranger",
        values.amount
          ? { amountPiastres: piastres(values.amount, "amount") }
          : {},
      ];
    case "check-subscriptions":
      return ["paymob/subscriptionCheck:dailySubscriptionCheck", {}];
    case "lose":
    case "hold":
      return [
        "paymob/fakeDelivery:setDelivery",
        { mode: command, count: count(values.count, "count") },
      ];
    case "delay":
      return [
        "paymob/fakeDelivery:setDelivery",
        {
          mode: "delay",
          count: count(values.count, "count"),
          delaySeconds:
            count(values.seconds, "seconds") ?? usage("--seconds is needed"),
        },
      ];
    case "send":
      return ["paymob/fakeDelivery:setDelivery", { mode: "send" }];
    case "release":
      return ["paymob/fakeDelivery:release", { reverse: values.reverse }];
    case "repeat":
      if (!values.callback) usage("--callback is needed");
      return [
        "paymob/fakeDelivery:repeat",
        { callbackId: values.callback, times: count(values.times, "times") },
      ];
    case "fail-next-call":
      if (!values.code || !ERROR_CODES.includes(values.code)) {
        usage(`--code must be one of ${ERROR_CODES.join(", ")}`);
      }
      return [
        "paymob/fake:failNextCall",
        {
          code: values.code,
          ...(values.method ? { method: values.method } : {}),
          afterEffect: values["after-effect"],
        },
      ];
    case "bad-signature":
      return ["paymob/simulate:badSignature", target("transaction")];
    case "callbacks":
      return [
        "paymob/fakeDelivery:recentCallbacks",
        { limit: count(values.limit, "limit") },
      ];
    case "calls":
      return [
        "paymob/fake:recentCalls",
        { limit: count(values.limit, "limit") },
      ];
    case "state":
      return [
        "paymob/simulate:overview",
        { limit: count(values.limit, "limit") },
      ];
    default:
      usage();
  }
}

const [fn, rawArgs] = plan();
// Leave out unset flags, so Convex sees them as missing, not null.
const args = Object.fromEntries(
  Object.entries(rawArgs).filter(([, value]) => value !== undefined),
);

if (values["dry-run"]) {
  console.log(`would run ${fn} ${JSON.stringify(args)}`);
  process.exit(0);
}

const run = spawnSync("npx", ["convex", "run", fn, JSON.stringify(args)], {
  cwd: ROOT,
  stdio: "inherit",
});
if (run.status !== 0) {
  console.error(`${fn} failed.`);
  process.exit(run.status ?? 1);
}
if (command === "bad-signature") {
  console.log(
    "The route must answer 403 (0 means it couldn't be reached; 404 means the callback routes aren't there yet).",
  );
}

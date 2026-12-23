import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({
  baseDirectory: import.meta.dirname,
});

// Any address on Paymob's domain: accept.paymob.com, eg.checkout.paymob.com, …
const PAYMOB_HOST = /\bpaymob\.com\b/i;

/**
 * Every call to Paymob goes through convex/paymob/ (YKPAY plan item 6): no
 * other file may name a Paymob address in a string or template. Comments
 * are not checked, so docs links in comments stay fine.
 * @type {import("eslint").Rule.RuleModule}
 */
const onlyInPaymobFolder = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Only convex/paymob/ may name Paymob's address; use getPaymobClient().",
    },
    messages: {
      onlyInPaymobFolder:
        "Paymob is called only from convex/paymob/: use getPaymobClient() (convex/paymob/client.ts).",
    },
    schema: [],
  },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value === "string" && PAYMOB_HOST.test(node.value)) {
          context.report({ node, messageId: "onlyInPaymobFolder" });
        }
      },
      TemplateElement(node) {
        if (PAYMOB_HOST.test(node.value.raw)) {
          context.report({ node, messageId: "onlyInPaymobFolder" });
        }
      },
    };
  },
};

export default [
  {
    ignores: [".next/**", "convex/_generated/**"],
  },
  ...compat.extends("next/core-web-vitals"),
  {
    // `pnpm lint` covers src, convex and scripts (next.config.js eslint.dirs).
    ignores: ["convex/paymob/**"],
    plugins: {
      paymob: { rules: { "only-in-paymob-folder": onlyInPaymobFolder } },
    },
    rules: { "paymob/only-in-paymob-folder": "error" },
  },
];

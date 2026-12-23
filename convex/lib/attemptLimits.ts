/**
 * The attempt counters of the donation form and the donor page's "Email me
 * a new link" (`donationStartLimits`). Plain helpers, no Convex imports.
 *
 * A counter key is a hash: neither the IP address nor the email is stored.
 * Both are first reduced to what one person can't cheaply vary.
 */

export type LimitKind = "ip" | "email" | "manage-ip" | "manage-email";

/** Counters older than this are deleted daily (the longest window is 1 h). */
export const LIMIT_COUNTER_KEEP_MS = 24 * 60 * 60 * 1000;

/** The bucket every request without a client IP shares. */
export const UNKNOWN_IP = "unknown";

/** Requests without an IP share one bucket, this many times the IP limit. */
export const UNKNOWN_IP_FACTOR = 10;

/**
 * SHA-256 of the shared secret and a value: a counter key that doesn't
 * store the value, and can't be reversed by hashing every IPv4.
 */
export async function limitKey(
  kind: LimitKind,
  value: string,
  secret: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${secret}\u0000${kind}\u0000${value}`),
  );
  const hex = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return `${kind}:${hex}`;
}

/** The first four groups of an IPv6 address, or null when it isn't one. */
function ipv6Network(ip: string): string | null {
  const [head = "", tail, ...more] = ip.split("::");
  if (more.length > 0) return null;
  const left = head === "" ? [] : head.split(":");
  const right = !tail ? [] : tail.split(":");
  const groups =
    tail === undefined
      ? left
      : [
          ...left,
          ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill(
            "0",
          ),
          ...right,
        ];
  if (
    groups.length !== 8 ||
    groups.some((part) => !/^[0-9a-f]{1,4}$/.test(part))
  ) {
    return null;
  }
  return groups
    .slice(0, 4)
    .map((part) => parseInt(part, 16).toString(16))
    .join(":");
}

/**
 * The IP a counter is kept for: an IPv4 address as it is, an IPv6 address
 * by its /64 (one connection owns all of it), `unknown` for none.
 */
export function ipForLimit(raw: string | undefined): string {
  const ip = raw?.trim().toLowerCase().slice(0, 64);
  if (!ip) return UNKNOWN_IP;
  if (!ip.includes(":")) return ip;
  // An IPv4 address written as IPv6.
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip)?.[1];
  if (mapped) return mapped;
  const network = ipv6Network(ip.split("%")[0] ?? ip);
  return network ? `${network}::/64` : ip;
}

const GMAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com",
  "googlemail.com",
]);

/**
 * The email a counter is kept for: without a `+tag`, and without the dots
 * Gmail ignores. Only for counting: the donor's address is saved and mailed
 * exactly as they typed it.
 */
export function emailForLimit(email: string): string {
  const value = email.trim().toLowerCase();
  const at = value.lastIndexOf("@");
  if (at < 1) return value;
  const domain = value.slice(at + 1);
  let local = value.slice(0, at).replace(/(?<=.)\+.*$/, "");
  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replaceAll(".", "") || local;
    return `${local}@gmail.com`;
  }
  return `${local}@${domain}`;
}

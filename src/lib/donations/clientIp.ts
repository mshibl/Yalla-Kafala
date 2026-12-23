/**
 * The donor's IP for the attempt limits (convex/lib/attemptLimits.ts).
 * `x-vercel-forwarded-for` is written by Vercel's own proxy, so a proxy in
 * front of it or the caller can't choose it; the others are what a local
 * site or another host reports. Undefined when none is there.
 */
export function clientIp(request: Request): string | undefined {
  const firstHop = (name: string) =>
    request.headers.get(name)?.split(",")[0]?.trim() || undefined;
  return (
    firstHop("x-vercel-forwarded-for") ??
    firstHop("x-forwarded-for") ??
    firstHop("x-real-ip")
  )?.slice(0, 64);
}

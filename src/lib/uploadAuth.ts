import { auth } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import { UploadThingError } from "uploadthing/server";
import { COUNCIL_COOKIE, councilTestMode } from "@/lib/councilTestMode";

/**
 * Throws unless the request comes from someone signed in to /admin: the only
 * place that uploads files. The same rule as the middleware's for /admin
 * pages. Clerk's `auth()` needs the middleware to run on /api/uploadthing,
 * which its matcher lists.
 */
export async function requireUploader(): Promise<{ userId: string }> {
  if (councilTestMode()) {
    const signedIn = (await cookies()).get(COUNCIL_COOKIE)?.value === "1";
    if (signedIn) return { userId: "council-admin" };
  } else {
    const { userId } = await auth();
    if (userId) return { userId };
  }
  throw new UploadThingError({ code: "FORBIDDEN", message: "Unauthorized" });
}

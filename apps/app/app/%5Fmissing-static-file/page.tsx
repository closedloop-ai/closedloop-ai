import { notFound } from "next/navigation";

/**
 * ISS-14664: the target of `next.config.ts`'s missing-static-file rewrite. It
 * sits outside `(authenticated)` so the 404 renders without that group's
 * layouts, which call Clerk `auth()` and throw when the proxy did not run.
 */
export default function MissingStaticFilePage(): never {
  notFound();
}

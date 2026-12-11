import type { DesktopAuthorizeRun } from "./desktop-authorize-run";

export function desktopRunCreatedAccount(
  run: Pick<DesktopAuthorizeRun, "issuedAt" | "userId">,
  user: { id: string; createdAt: number } | null
): boolean {
  return (
    user !== null &&
    (run.userId === undefined || run.userId === user.id) &&
    user.createdAt >= run.issuedAt
  );
}

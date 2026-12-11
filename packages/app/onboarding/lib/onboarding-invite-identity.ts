import type { AuthSnapshot } from "../../shared/auth/auth-adapter";

export function inviteEvidenceIdentity(
  authSnapshot: Pick<AuthSnapshot, "orgId" | "userId">
): string | null {
  return authSnapshot.userId
    ? `${authSnapshot.userId}:${authSnapshot.orgId ?? ""}`
    : null;
}

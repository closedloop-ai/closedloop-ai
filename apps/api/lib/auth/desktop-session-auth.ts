import type { User } from "@repo/api/src/types/user";
import { verifyDesktopAccessToken } from "@repo/auth/desktop-session-jwt";
import { organizationsService } from "@/app/organizations/service";
import { usersService } from "@/app/users/service";

export type ResolvedDesktopSessionContext = {
  user: User;
  organizationId: string;
  clerkOrgId: string;
  desktopSessionId: string;
};

export async function resolveDesktopSessionContext(
  token: string
): Promise<ResolvedDesktopSessionContext | null> {
  let claims: Awaited<ReturnType<typeof verifyDesktopAccessToken>>;
  try {
    claims = await verifyDesktopAccessToken(token);
  } catch {
    return null;
  }

  const user = await usersService.findById(
    claims.userId,
    claims.organizationId
  );
  if (!user?.active) {
    return null;
  }

  const organization = await organizationsService.findById(
    claims.organizationId
  );
  if (!organization) {
    return null;
  }

  return {
    user,
    organizationId: organization.id,
    clerkOrgId: organization.clerkId,
    desktopSessionId: claims.sessionId,
  };
}

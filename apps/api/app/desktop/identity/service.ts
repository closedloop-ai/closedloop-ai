import "server-only";

import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { clerkService } from "@/lib/auth/clerk-service";

export const desktopIdentityService = {
  async get(
    userId: string,
    organizationId: string
  ): Promise<DesktopIdentity | null> {
    const user = await withDb((db) =>
      db.user.findFirst({
        where: { id: userId, organizationId },
        select: {
          id: true,
          organizationId: true,
          email: true,
          firstName: true,
          lastName: true,
          avatarUrl: true,
          organization: {
            select: {
              name: true,
              slug: true,
              clerkId: true,
            },
          },
        },
      })
    );

    if (!user) {
      return null;
    }

    const organizationImageUrl = await readOrganizationImageUrl(
      user.organization?.clerkId
    );

    return {
      userId: user.id,
      organizationId: user.organizationId,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      organizationName: user.organization?.name ?? null,
      ...(user.organization?.slug
        ? { organizationSlug: user.organization.slug }
        : {}),
      sessionSyncPolicyEnabled: true,
      sessionSyncPolicySupported: true,
      ...(organizationImageUrl ? { organizationImageUrl } : {}),
      ...(user.avatarUrl ? { userImageUrl: user.avatarUrl } : {}),
    };
  },
};

const ORGANIZATION_IMAGE_TIMEOUT_MS = 2000;

async function readOrganizationImageUrl(
  organizationClerkId: string | undefined
): Promise<string | undefined> {
  if (!organizationClerkId) {
    return undefined;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const organization = await Promise.race([
      clerkService.getOrganization(organizationClerkId),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `Clerk organization read exceeded ${ORGANIZATION_IMAGE_TIMEOUT_MS}ms`
              )
            ),
          ORGANIZATION_IMAGE_TIMEOUT_MS
        );
      }),
    ]);
    return organization.imageUrl ?? undefined;
  } catch (error) {
    log.warn("desktop_identity_organization_image_unavailable", {
      organizationClerkId,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

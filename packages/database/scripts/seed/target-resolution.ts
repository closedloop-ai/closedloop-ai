import type { PrismaClient } from "../../generated/client";
import { SeedOrgPreflightStatus } from "./non-empty-org-guard";
import { SeedAuditMode } from "./profiles";
import { SeedResetFailureReason } from "./reset";

export type ResolvedSeedTarget = {
  organizationId: string;
  userId: string;
  userEmail: string;
  source: "legacy-default" | "explicit-flags" | "inferred";
};

export async function resolveSeedTarget(
  prisma: PrismaClient,
  options: {
    resetRequested: boolean;
    organizationId?: string;
    userId?: string;
  }
): Promise<ResolvedSeedTarget> {
  const hasExplicitTarget = Boolean(options.organizationId || options.userId);
  if (!(options.resetRequested || hasExplicitTarget)) {
    return resolveLegacySeedTarget(prisma);
  }

  const organization = options.organizationId
    ? await prisma.organization.findUnique({
        where: { id: options.organizationId },
        select: { id: true },
      })
    : await resolveOnlyOrganization(prisma);
  if (!organization) {
    throw new Error(
      `${SeedResetFailureReason.ResetTargetNotFound}: target organization was not found.`
    );
  }

  const user = options.userId
    ? await prisma.user.findFirst({
        where: { id: options.userId, organizationId: organization.id },
        select: { id: true, organizationId: true, email: true },
      })
    : await resolveOnlyUser(prisma, organization.id);
  if (!user) {
    throw new Error(
      `${SeedResetFailureReason.ResetUserNotInOrg}: target user was not found in the target organization.`
    );
  }

  return {
    organizationId: organization.id,
    userId: user.id,
    userEmail: user.email,
    source: hasExplicitTarget ? "explicit-flags" : "inferred",
  };
}

export async function resolveLegacySeedTarget(
  prisma: PrismaClient
): Promise<ResolvedSeedTarget> {
  const user = await prisma.user.findFirst({
    select: {
      id: true,
      organizationId: true,
      email: true,
    },
    orderBy: { createdAt: "asc" },
  });

  if (!user) {
    throw new Error(
      "No users found in the database. Ensure at least one user exists before seeding."
    );
  }

  const organization = await prisma.organization.findUnique({
    where: { id: user.organizationId },
    select: { id: true },
  });

  if (!organization) {
    throw new Error(
      `Organization not found for resolved user (organizationId=${user.organizationId})`
    );
  }

  return {
    organizationId: organization.id,
    userId: user.id,
    userEmail: user.email,
    source: "legacy-default",
  };
}

export async function resolveOnlyOrganization(
  prisma: PrismaClient
): Promise<{ id: string } | null> {
  const organizations = await prisma.organization.findMany({
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: 2,
  });
  if (organizations.length > 1) {
    throw new Error(
      `${SeedResetFailureReason.ResetTargetAmbiguous}: multiple organizations exist; pass --organization-id.`
    );
  }
  return organizations[0] ?? null;
}

export function resolveAuditMode({
  conflicts,
  status,
  forceOverwrite,
}: {
  conflicts: readonly string[];
  status: SeedOrgPreflightStatus;
  forceOverwrite: boolean;
}): SeedAuditMode {
  if (conflicts.length > 0 && forceOverwrite) {
    return SeedAuditMode.ForceOverwriteNonEmpty;
  }
  if (status === SeedOrgPreflightStatus.SeedOwned) {
    return SeedAuditMode.IdempotentSeedOrg;
  }
  return SeedAuditMode.CleanOrg;
}

export async function resolveOnlyUser(
  prisma: PrismaClient,
  organizationId: string
): Promise<{ id: string; email: string } | null> {
  const users = await prisma.user.findMany({
    where: { organizationId },
    select: { id: true, email: true },
    orderBy: { createdAt: "asc" },
    take: 2,
  });
  if (users.length > 1) {
    throw new Error(
      `${SeedResetFailureReason.ResetUserAmbiguous}: multiple users exist in the target organization; pass --user-id.`
    );
  }
  return users[0] ?? null;
}

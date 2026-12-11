import { z } from "zod";
import type { PrismaClient } from "../../generated/client";
import { deterministicUuid } from "./helpers";
import { SeedSetupFailureMarker } from "./setup-failure";

export const BOOTSTRAP_ORG_ID = deterministicUuid(
  "preview-bootstrap-organization-v1"
);
export const BOOTSTRAP_USER_ID = deterministicUuid("preview-bootstrap-user-v1");

const SYNTHETIC_ORG_CLERK_ID = "seed_preview_org_synthetic";
const SYNTHETIC_USER_CLERK_ID = "seed_preview_user_synthetic";
const SYNTHETIC_ORG_SLUG = "preview-seed-org";
const SYNTHETIC_ORG_NAME = "Preview Seed Organization";
const SYNTHETIC_USER_EMAIL = "seed-preview-bootstrap@example.com";

const SANDBOX_DEFAULT_ORG_SLUG = "seed-sandbox";
const SANDBOX_DEFAULT_ORG_NAME = "Seed Sandbox";
const SANDBOX_DEFAULT_USER_EMAIL = "seed-sandbox@example.com";
const SANDBOX_DEFAULT_USER_CLERK_ID = "seed_sandbox_user_synthetic";

export type BootstrapResult = {
  organizationId: string;
  userId: string;
};

export const BootstrapIdentitySource = {
  Sandbox: "sandbox",
  Synthetic: "synthetic",
} as const;
export type BootstrapIdentitySource =
  (typeof BootstrapIdentitySource)[keyof typeof BootstrapIdentitySource];

export type ResolvedBootstrapIdentity = {
  orgClerkId: string;
  userClerkId: string;
  orgSlug: string;
  orgName: string;
  userEmail: string;
  source: BootstrapIdentitySource;
};

export async function ensureBootstrapUser(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env
): Promise<BootstrapResult> {
  try {
    const identity = resolveBootstrapIdentity(env);
    const namespace = bootstrapOrgNamespaceSchema.parse(
      env.SEED_BOOTSTRAP_ORG_NAMESPACE
    );
    const organizationId = resolveBootstrapOrgId(
      identity.orgClerkId,
      namespace
    );
    const userId = resolveBootstrapUserId(identity.userClerkId);
    const organization = await prisma.organization.upsert({
      where: { clerkId: identity.orgClerkId },
      update: {},
      create: {
        id: organizationId,
        clerkId: identity.orgClerkId,
        name: identity.orgName,
        slug: identity.orgSlug,
      },
    });
    const user = await prisma.user.upsert({
      where: {
        clerkId_organizationId: {
          clerkId: identity.userClerkId,
          organizationId: organization.id,
        },
      },
      update: {},
      create: {
        id: userId,
        clerkId: identity.userClerkId,
        organizationId: organization.id,
        email: identity.userEmail,
      },
    });
    return { organizationId: organization.id, userId: user.id };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${SeedSetupFailureMarker.Bootstrap}: ${detail}`);
  }
}

export function applyBootstrapTarget(
  cliTarget: { organizationId?: string; userId?: string },
  bootstrap: BootstrapResult | undefined
): { organizationId?: string; userId?: string } {
  return {
    organizationId: cliTarget.organizationId ?? bootstrap?.organizationId,
    userId: cliTarget.userId ?? bootstrap?.userId,
  };
}

const sandboxIdentitySchema = z
  .object({
    orgClerkId: z.string().trim().min(1).optional(),
    userClerkId: z.string().trim().min(1).optional(),
    orgSlug: z.string().trim().min(1).optional(),
    orgName: z.string().trim().min(1).optional(),
    userEmail: z.string().trim().min(1).optional(),
  })
  .refine(
    (config) =>
      config.userClerkId === undefined || config.orgClerkId !== undefined,
    {
      message:
        "SEED_SANDBOX_CLERK_USER_ID requires SEED_SANDBOX_CLERK_ORG_ID to be set.",
    }
  )
  .refine(
    (config) =>
      config.orgClerkId !== undefined ||
      (config.orgSlug === undefined &&
        config.orgName === undefined &&
        config.userEmail === undefined),
    {
      message:
        "SEED_SANDBOX_ORG_SLUG / _ORG_NAME / _USER_EMAIL only apply when SEED_SANDBOX_CLERK_ORG_ID is set.",
    }
  );

export function resolveBootstrapIdentity(
  env: NodeJS.ProcessEnv
): ResolvedBootstrapIdentity {
  const parsed = sandboxIdentitySchema.parse({
    orgClerkId: blankToUndefined(env.SEED_SANDBOX_CLERK_ORG_ID),
    userClerkId: blankToUndefined(env.SEED_SANDBOX_CLERK_USER_ID),
    orgSlug: blankToUndefined(env.SEED_SANDBOX_ORG_SLUG),
    orgName: blankToUndefined(env.SEED_SANDBOX_ORG_NAME),
    userEmail: blankToUndefined(env.SEED_SANDBOX_USER_EMAIL),
  });

  const isSandbox = parsed.orgClerkId !== undefined;
  return {
    orgClerkId: parsed.orgClerkId ?? SYNTHETIC_ORG_CLERK_ID,
    userClerkId:
      parsed.userClerkId ??
      (isSandbox ? SANDBOX_DEFAULT_USER_CLERK_ID : SYNTHETIC_USER_CLERK_ID),
    orgSlug:
      parsed.orgSlug ??
      (isSandbox ? SANDBOX_DEFAULT_ORG_SLUG : SYNTHETIC_ORG_SLUG),
    orgName:
      parsed.orgName ??
      (isSandbox ? SANDBOX_DEFAULT_ORG_NAME : SYNTHETIC_ORG_NAME),
    userEmail:
      parsed.userEmail ??
      (isSandbox ? SANDBOX_DEFAULT_USER_EMAIL : SYNTHETIC_USER_EMAIL),
    source: isSandbox
      ? BootstrapIdentitySource.Sandbox
      : BootstrapIdentitySource.Synthetic,
  };
}

function blankToUndefined(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveBootstrapOrgId(orgClerkId: string, namespace?: string): string {
  if (namespace) {
    return deterministicUuid(
      `preview-bootstrap-organization-v1:${orgClerkId}:${namespace}`
    );
  }
  return orgClerkId === SYNTHETIC_ORG_CLERK_ID
    ? BOOTSTRAP_ORG_ID
    : deterministicUuid(`preview-bootstrap-organization-v1:${orgClerkId}`);
}

function resolveBootstrapUserId(userClerkId: string): string {
  return userClerkId === SYNTHETIC_USER_CLERK_ID
    ? BOOTSTRAP_USER_ID
    : deterministicUuid(`preview-bootstrap-user-v1:${userClerkId}`);
}

const bootstrapOrgNamespaceSchema = z.uuid().optional();

import type { Organization } from "@repo/api/src/types/organization";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { z } from "zod";
import { clerkService } from "@/lib/auth/clerk-service";
import { getOrgAdminStatus } from "@/lib/auth/org-admin";
import { orgAdminDenialResponse } from "@/lib/auth/org-admin-denial";
import { getPrismaErrorCode, matchesPrismaP2002Target } from "@/lib/db-utils";
import {
  type OrgAdminDenialContext,
  OrgAdminGate,
  reportOrgAdminDenial,
} from "@/lib/observability/admin-denial-telemetry";
import {
  badRequestResponse,
  conflictResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { organizationsService } from "./service";
import {
  type UpdateOrganizationBody,
  validateChangedOrganizationSlug,
} from "./validators";

const SLUG_UNAVAILABLE_MESSAGE = "Slug is unavailable";
const slugConflictTargetSchema = z.union([
  z.literal("organizations_slug_key"),
  z.tuple([z.literal("slug")]),
]);

export async function updateOrganizationForRoute({
  body,
  clerkOrgId,
  clerkUserId,
  id,
}: {
  body: UpdateOrganizationBody;
  clerkOrgId: string;
  clerkUserId: string;
  id: string;
}) {
  const adminOnlyFieldDenial = await enforceAdminOnlyFieldGate({
    body,
    clerkOrgId,
    clerkUserId,
    id,
  });
  if (adminOnlyFieldDenial) {
    return adminOnlyFieldDenial;
  }

  if (body.slug === undefined) {
    return updateOrganizationLocally({ body, clerkOrgId, clerkUserId, id });
  }

  const currentOrganization = await organizationsService.findDetailById(id);

  if (!currentOrganization) {
    return notFoundResponse("Organization");
  }

  if (body.slug === currentOrganization.slug) {
    return updateOrganizationWithUnchangedSlug({
      body,
      clerkOrgId,
      clerkUserId,
      currentOrganization,
      id,
    });
  }

  const parsedSlug = validateChangedOrganizationSlug(body.slug);

  if (!parsedSlug.success) {
    return badRequestResponse(parsedSlug.error);
  }

  const slugAdminStatus = await getOrgAdminStatus(clerkOrgId, clerkUserId);

  if (!slugAdminStatus.isAdmin) {
    return denyNonAdmin({
      clerkOrgId,
      clerkUserId,
      fields: ["slug"],
      gate: OrgAdminGate.SlugChange,
      reason: slugAdminStatus.reason,
    });
  }

  const existingOrganization = await organizationsService.findBySlug(
    parsedSlug.slug
  );

  if (existingOrganization && existingOrganization.id !== id) {
    return conflictResponse(SLUG_UNAVAILABLE_MESSAGE);
  }

  try {
    await clerkService.updateOrganization(clerkOrgId, {
      slug: parsedSlug.slug,
      ...(body.name !== undefined && { name: body.name }),
    });
  } catch (error) {
    log.error("org_slug_clerk_update_failed", {
      error: parseError(error),
      organizationId: id,
      clerkOrgId,
      slug: parsedSlug.slug,
      clerkStatus: isClerkApiError(error) ? error.status : undefined,
      clerkErrors: isClerkApiError(error)
        ? JSON.stringify(error.errors)
        : undefined,
    });
    if (isClerkConflictOrForbidden(error)) {
      return conflictResponse(SLUG_UNAVAILABLE_MESSAGE);
    }
    throw error;
  }

  let organization: Organization | null;
  try {
    organization = await organizationsService.update(id, {
      ...body,
      slug: parsedSlug.slug,
    });
  } catch (error) {
    rollbackClerk(clerkOrgId, currentOrganization, body);
    if (isSlugConflictError(error)) {
      return conflictResponse(SLUG_UNAVAILABLE_MESSAGE);
    }
    throw error;
  }

  if (!organization) {
    rollbackClerk(clerkOrgId, currentOrganization, body);
    return notFoundResponse("Organization");
  }

  return successResponse(organization);
}

function rollbackClerk(
  clerkOrgId: string,
  currentOrganization: Organization,
  body: UpdateOrganizationBody
): void {
  waitUntil(
    clerkService
      .updateOrganization(clerkOrgId, {
        slug: currentOrganization.slug,
        ...(body.name !== undefined && { name: currentOrganization.name }),
      })
      .catch((rollbackError) => {
        log.error("org_slug_db_fail_clerk_rollback_failed", {
          error: parseError(rollbackError),
          organizationId: currentOrganization.id,
          slug: currentOrganization.slug,
        });
      })
  );
}

function isClerkApiError(
  error: unknown
): error is { status: number; errors: unknown[] } {
  return (
    error !== null &&
    typeof error === "object" &&
    "status" in error &&
    typeof (error as { status: unknown }).status === "number"
  );
}

function isClerkConflictOrForbidden(error: unknown): boolean {
  if (!isClerkApiError(error)) {
    return false;
  }
  return error.status === 403 || error.status === 409;
}

async function updateOrganizationLocally({
  body,
  clerkOrgId,
  clerkUserId,
  id,
}: {
  body: UpdateOrganizationBody;
  clerkOrgId: string;
  clerkUserId: string;
  id: string;
}) {
  const organization = await organizationsService.update(id, body);

  if (!organization) {
    return notFoundResponse("Organization");
  }

  if (body.name !== undefined) {
    try {
      await clerkService.updateOrganization(clerkOrgId, {
        name: body.name,
      });
    } catch (error) {
      log.error("org_name_clerk_sync_failed", {
        error: parseError(error),
        organizationId: id,
        clerkUserId,
      });
    }
  }

  return successResponse(organization);
}

async function updateOrganizationWithUnchangedSlug({
  body,
  clerkOrgId,
  clerkUserId,
  currentOrganization,
  id,
}: {
  body: UpdateOrganizationBody;
  clerkOrgId: string;
  clerkUserId: string;
  currentOrganization: Organization;
  id: string;
}) {
  const { slug: _slug, ...bodyWithoutSlug } = body;

  if (Object.keys(bodyWithoutSlug).length === 0) {
    return successResponse(currentOrganization);
  }

  const organization = await organizationsService.update(id, bodyWithoutSlug);

  if (!organization) {
    return notFoundResponse("Organization");
  }

  if (bodyWithoutSlug.name !== undefined) {
    try {
      await clerkService.updateOrganization(clerkOrgId, {
        name: bodyWithoutSlug.name,
      });
    } catch (error) {
      log.error("org_name_clerk_sync_failed", {
        error: parseError(error),
        organizationId: id,
        clerkUserId,
      });
    }
  }

  return successResponse(organization);
}

function isSlugConflictError(error: unknown): boolean {
  return (
    getPrismaErrorCode(error) === "P2002" &&
    matchesPrismaP2002Target(
      error,
      (target) => slugConflictTargetSchema.safeParse(target).success
    )
  );
}

async function enforceAdminOnlyFieldGate({
  body,
  clerkOrgId,
  clerkUserId,
  id,
}: {
  body: UpdateOrganizationBody;
  clerkOrgId: string;
  clerkUserId: string;
  id: string;
}) {
  const deniedFields = ADMIN_ONLY_ORGANIZATION_FIELDS.filter(
    (field) => body[field] !== undefined
  );
  if (deniedFields.length === 0) {
    return null;
  }
  const organization = await organizationsService.findById(id);
  if (!organization) {
    return notFoundResponse("Organization");
  }
  const adminStatus = await getOrgAdminStatus(clerkOrgId, clerkUserId);
  if (!adminStatus.isAdmin) {
    return denyNonAdmin({
      clerkOrgId,
      clerkUserId,
      fields: deniedFields,
      gate: OrgAdminGate.AdminOnlyField,
      reason: adminStatus.reason,
    });
  }
  return null;
}

function denyNonAdmin(context: OrgAdminDenialContext) {
  reportOrgAdminDenial(context);
  return orgAdminDenialResponse(context.reason);
}

const ADMIN_ONLY_ORGANIZATION_FIELDS = [
  "searchIncludeTranscripts",
  "settings",
] as const satisfies readonly (keyof UpdateOrganizationBody)[];

import { POSTHOG_ORGANIZATION_GROUP_TYPE } from "@repo/analytics/feature-flags";
import { analytics } from "@repo/analytics/server";
import type { CreateUserInput } from "@repo/api/src/types/user";
import type {
  DeletedObjectJSON,
  OrganizationJSON,
  OrganizationMembershipJSON,
  UserJSON,
} from "@repo/auth/server";
import { log } from "@repo/observability/log";
import {
  clerkService,
  invalidateUserExternalAccountProviders,
} from "@/lib/auth/clerk-service";
import { getPrismaErrorCode } from "@/lib/db-utils";
import { drainRevokeRequests } from "../../doc-sync/internal/revoke-drain";
import { deactivateAndRecordRevokes } from "../../doc-sync/internal/revoke-queue";
import { organizationsService } from "../../organizations/service";
import { usersService } from "../../users/service";
import {
  mapClerkUserToInput,
  mapClerkUserToUpdateInput,
  mapMembershipToInput,
} from "./webhook-mappers";

export async function handleUserCreated(data: UserJSON): Promise<Response> {
  const email = data.email_addresses.at(0)?.email_address;

  analytics.identify({
    distinctId: data.id,
    properties: {
      email,
      firstName: data.first_name,
      lastName: data.last_name,
      createdAt: new Date(data.created_at),
      avatar: data.image_url,
    },
  });

  analytics.capture({
    event: "User Created",
    distinctId: data.id,
  });

  if (email) {
    for (const membership of data.organization_memberships ?? []) {
      const organization = await organizationsService.findOrCreateByClerkId(
        membership.organization.id,
        membership.organization
      );

      await usersService.upsertByClerkIdAndOrg(
        mapClerkUserToInput(data, organization.id),
        clerkMirrorStamp(data.updated_at)
      );
    }
  }

  return new Response("User created", { status: 201 });
}

export async function handleUserUpdated(data: UserJSON): Promise<Response> {
  const updateInput = mapClerkUserToUpdateInput(data);

  analytics.identify({
    distinctId: data.id,
    properties: {
      email: updateInput.email,
      firstName: updateInput.firstName,
      lastName: updateInput.lastName,
      createdAt: new Date(data.created_at),
      avatar: updateInput.avatarUrl,
      phoneNumber: updateInput.phoneNumber,
    },
  });

  analytics.capture({
    event: "User Updated",
    distinctId: data.id,
  });

  invalidateUserExternalAccountProviders(data.id);

  const clerkUpdatedAt = clerkMirrorStamp(data.updated_at);
  if (!clerkUpdatedAt) {
    log.warn("[webhook/auth] Skipped user mirror write: unusable updated_at", {
      clerkId: data.id,
      updatedAt: data.updated_at,
    });
    return new Response(null, { status: 204 });
  }

  const rowsWritten = await usersService.updateByClerkId(
    data.id,
    updateInput,
    clerkUpdatedAt
  );

  if (rowsWritten === 0) {
    log.info("[webhook/auth] user.updated mirrored no rows", {
      clerkId: data.id,
      clerkUpdatedAt: data.updated_at,
    });
  }

  return new Response(null, { status: 204 });
}

export async function handleUserDeleted(
  data: DeletedObjectJSON
): Promise<Response> {
  if (data.id) {
    analytics.identify({
      distinctId: data.id,
      properties: {
        deleted: new Date(),
      },
    });

    analytics.capture({
      event: "User Deleted",
      distinctId: data.id,
    });

    const clerkId = data.id;
    const revokes = await deactivateAndRecordRevokes(async () =>
      (await usersService.deactivateAllByClerkId(clerkId)).map(
        ({ id, organizationId }) => ({ organizationId, target: { userId: id } })
      )
    );
    await drainRevokeRequests(revokes);
  }

  return new Response(null, { status: 204 });
}

export async function handleOrganizationCreated(
  data: OrganizationJSON
): Promise<Response> {
  analytics.groupIdentify({
    groupKey: data.id,
    groupType: POSTHOG_ORGANIZATION_GROUP_TYPE,
    distinctId: data.created_by,
    properties: {
      name: data.name,
      avatar: data.image_url,
    },
  });

  if (data.created_by) {
    analytics.capture({
      event: "Organization Created",
      distinctId: data.created_by,
    });
  }

  await organizationsService.findOrCreateByClerkId(data.id, {
    name: data.name,
    slug: data.slug,
  });
  await syncOrganizationFromClerk(data, "organization.created");

  return new Response("Organization created", { status: 201 });
}

export async function handleOrganizationUpdated(
  data: OrganizationJSON
): Promise<Response> {
  analytics.groupIdentify({
    groupKey: data.id,
    groupType: POSTHOG_ORGANIZATION_GROUP_TYPE,
    distinctId: data.created_by,
    properties: {
      name: data.name,
      avatar: data.image_url,
    },
  });

  if (data.created_by) {
    analytics.capture({
      event: "Organization Updated",
      distinctId: data.created_by,
    });
  }

  await organizationsService.findOrCreateByClerkId(data.id, {
    name: data.name,
    slug: data.slug,
  });
  await syncOrganizationFromClerk(data, "organization.updated");

  return new Response(null, { status: 204 });
}

export async function handleOrganizationDeleted(
  data: DeletedObjectJSON
): Promise<Response> {
  analytics.groupIdentify({
    groupKey: data.id ?? "<unknown>",
    groupType: POSTHOG_ORGANIZATION_GROUP_TYPE,
    properties: {
      slug: data.slug,
    },
  });

  analytics.capture({
    event: "Organization Deleted",
    distinctId: data.id ?? "<unknown>",
  });

  if (data.id) {
    const clerkId = data.id;
    const revokes = await deactivateAndRecordRevokes(async () => {
      const organization =
        await organizationsService.deactivateByClerkId(clerkId);
      return organization
        ? [
            {
              organizationId: organization.id,
              target: { orgId: organization.id },
            },
          ]
        : [];
    });
    await drainRevokeRequests(revokes);
  }

  return new Response(null, { status: 204 });
}

export async function handleOrganizationMembershipCreated(
  data: OrganizationMembershipJSON
): Promise<Response> {
  const userId = data.public_user_data.user_id;

  analytics.groupIdentify({
    groupKey: data.organization.id,
    groupType: POSTHOG_ORGANIZATION_GROUP_TYPE,
    distinctId: userId,
  });

  analytics.capture({
    event: "Organization Member Created",
    distinctId: userId,
  });

  const organization = await organizationsService.findOrCreateByClerkId(
    data.organization.id,
    data.organization
  );

  if (userId) {
    const mapped = mapMembershipToInput(data, organization.id);

    if (mapped.email) {
      await usersService.upsertByClerkIdAndOrg(mapped as CreateUserInput);
    } else {
      log.info(
        "Membership identifier is not email-shaped, fetching from Clerk",
        {
          userId,
          identifier: data.public_user_data.identifier,
        }
      );
      const clerkUser = await clerkService.getUser(userId);
      await usersService.upsertByClerkIdAndOrg({
        ...mapped,
        email: clerkUser.email,
        phoneNumber: clerkUser.phoneNumber,
      });
    }
  }

  return new Response("Organization membership created", { status: 201 });
}

export function handleOrganizationMembershipUpdated(
  data: OrganizationMembershipJSON
): Response {
  const userId = data.public_user_data.user_id;

  analytics.groupIdentify({
    groupKey: data.organization.id,
    groupType: POSTHOG_ORGANIZATION_GROUP_TYPE,
    distinctId: userId,
  });

  analytics.capture({
    event: "Organization Member Updated",
    distinctId: userId,
  });

  return new Response(null, { status: 204 });
}

export async function handleOrganizationMembershipDeleted(
  data: OrganizationMembershipJSON
): Promise<Response> {
  const userId = data.public_user_data.user_id;

  analytics.capture({
    event: "Organization Member Deleted",
    distinctId: userId,
  });

  if (userId) {
    const organization = await organizationsService.findByClerkId(
      data.organization.id
    );

    if (organization) {
      const revokes = await deactivateAndRecordRevokes(async () => {
        const deactivatedId = await deactivateMember(userId, organization.id);
        return deactivatedId === null
          ? []
          : [
              {
                organizationId: organization.id,
                target: { userId: deactivatedId },
              },
            ];
      });
      await drainRevokeRequests(revokes);
    }
  }

  return new Response(null, { status: 204 });
}

async function syncOrganizationFromClerk(
  data: OrganizationJSON,
  eventType: "organization.created" | "organization.updated"
): Promise<void> {
  const clerkUpdatedAt = clerkMirrorStamp(data.updated_at);
  if (!clerkUpdatedAt) {
    log.warn(
      "[webhook/auth] Skipped organization mirror write: unusable updated_at",
      { eventType, clerkOrgId: data.id, updatedAt: data.updated_at }
    );
    return;
  }

  const rowsWritten = await organizationsService.updateByClerkId(
    data.id,
    { name: data.name, slug: data.slug },
    clerkUpdatedAt
  );

  if (rowsWritten === 0) {
    log.info("[webhook/auth] Ignored stale organization delivery", {
      eventType,
      clerkOrgId: data.id,
      clerkUpdatedAt: data.updated_at,
    });
  }
}

function clerkMirrorStamp(updatedAt: number): Date | null {
  const stamp = new Date(updatedAt);
  return Number.isNaN(stamp.getTime()) ? null : stamp;
}

async function deactivateMember(
  clerkUserId: string,
  organizationId: string
): Promise<string | null> {
  try {
    const { id } = await usersService.deactivateByClerkIdAndOrg(
      clerkUserId,
      organizationId
    );
    return id;
  } catch (error) {
    if (getPrismaErrorCode(error) === "P2025") {
      log.info("User not found for deactivation, skipping", {
        clerkId: clerkUserId,
        organizationId,
      });
      return null;
    }
    throw error;
  }
}

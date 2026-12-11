import "server-only";

import type { User } from "@repo/api/src/types/user";
import { BoundedMap } from "@repo/lib/bounded-map";
import { log } from "@repo/observability/log";
import { organizationsService } from "@/app/organizations/service";
import { usersService } from "@/app/users/service";
import { clerkService } from "@/lib/auth/clerk-service";

export async function findOrCreateUser(
  clerkUserId: string,
  clerkOrgId: string
): Promise<User | null> {
  const organization =
    await organizationsService.findOrCreateByClerkId(clerkOrgId);

  const existingUser = await usersService.findByClerkIdAndOrg(
    clerkUserId,
    organization.id
  );

  if (existingUser) {
    return existingUser;
  }

  const key = `${clerkUserId}:${organization.id}`;
  const inFlight = syncFromClerkInFlight.get(key);
  if (inFlight) {
    return await inFlight;
  }

  const sync = syncUserFromClerk(clerkUserId, organization.id).finally(() => {
    if (syncFromClerkInFlight.get(key) === sync) {
      syncFromClerkInFlight.delete(key);
    }
  });
  syncFromClerkInFlight.set(key, sync);
  return await sync;
}

export const IN_FLIGHT_SYNC_MAX_KEYS = 1000;

const syncFromClerkInFlight = new BoundedMap<string, Promise<User | null>>(
  IN_FLIGHT_SYNC_MAX_KEYS
);

async function syncUserFromClerk(
  clerkUserId: string,
  organizationId: string
): Promise<User | null> {
  log.info("User not found, fetching from Clerk", { clerkUserId });

  const clerkUser = await clerkService.getUser(clerkUserId);

  const user = await usersService.upsertByClerkIdAndOrg({
    clerkId: clerkUserId,
    organizationId,
    email: clerkUser.email,
    firstName: clerkUser.firstName,
    lastName: clerkUser.lastName,
    avatarUrl: clerkUser.imageUrl,
    phoneNumber: clerkUser.phoneNumber,
  });

  log.info("Created/updated user from Clerk", {
    userId: user.id,
    clerkUserId,
    organizationId,
  });

  return user;
}

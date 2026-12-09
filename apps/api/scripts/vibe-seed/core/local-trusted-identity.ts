import { Result } from "@repo/api/src/types/result";
import {
  E2E_LOCAL_TRUSTED_ORG_ID_ENV,
  E2E_LOCAL_TRUSTED_ORG_SLUG_ENV,
  E2E_LOCAL_TRUSTED_USER_ID_ENV,
  LOCAL_TRUSTED_ORG_ID,
} from "@repo/auth/auth-mode";
import { withDb } from "@repo/database";
import { usersService } from "@/app/users/service";
import { refuse, type VibeSeedRefusal, VibeSeedRefusalCode } from "../guards";
import { vibeSeedAvatar } from "./person-avatars";
import { VIBE_SEED_ORGANIZATION } from "./seed-identity";
import { reserveSeedUser, seedOrganizationId } from "./seed-ids";
import { VIBE_SEED_SIGNED_IN_PERSON } from "./seed-people";

export type LocalTrustedSeedIdentity = {
  organizationId: string;
  userId: string;
};

const OVERRIDE_ENV_KEYS = [
  E2E_LOCAL_TRUSTED_ORG_ID_ENV,
  E2E_LOCAL_TRUSTED_ORG_SLUG_ENV,
  E2E_LOCAL_TRUSTED_USER_ID_ENV,
] as const;

export function checkNoLocalTrustedOverride(
  env: NodeJS.ProcessEnv
): Result<true, VibeSeedRefusal> {
  const set = OVERRIDE_ENV_KEYS.filter((key) => env[key]?.trim());
  if (set.length > 0) {
    return refuse(
      VibeSeedRefusalCode.LocalTrustedOverrideSet,
      `unset ${set.join(", ")}: the vibe stack runs local_trusted with the default ids, so the seed must target them too.`
    );
  }
  return Result.ok(true);
}

export async function ensureSeedIdentity(
  seededAt: Date
): Promise<LocalTrustedSeedIdentity> {
  const organizationFields = {
    name: VIBE_SEED_ORGANIZATION.name,
    slug: VIBE_SEED_ORGANIZATION.slug,
  };
  const organization = await withDb((db) =>
    db.organization.upsert({
      where: { clerkId: LOCAL_TRUSTED_ORG_ID },
      create: {
        id: seedOrganizationId(LOCAL_TRUSTED_ORG_ID, seededAt),
        clerkId: LOCAL_TRUSTED_ORG_ID,
        ...organizationFields,
      },
      update: organizationFields,
      select: { id: true },
    })
  );
  await reserveSeedUser({
    clerkId: VIBE_SEED_SIGNED_IN_PERSON.clerkId,
    organizationId: organization.id,
    email: VIBE_SEED_SIGNED_IN_PERSON.email,
  });
  const user = await usersService.upsertByClerkIdAndOrg({
    clerkId: VIBE_SEED_SIGNED_IN_PERSON.clerkId,
    organizationId: organization.id,
    email: VIBE_SEED_SIGNED_IN_PERSON.email,
    firstName: VIBE_SEED_SIGNED_IN_PERSON.firstName,
    lastName: VIBE_SEED_SIGNED_IN_PERSON.lastName,
    avatarUrl: vibeSeedAvatar(VIBE_SEED_SIGNED_IN_PERSON.githubUsername),
    phoneNumber: null,
    role: VIBE_SEED_SIGNED_IN_PERSON.role,
  });
  return { organizationId: organization.id, userId: user.id };
}

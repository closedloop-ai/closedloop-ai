import type { JsonObject } from "@repo/api/src/types/common";
import type {
  CreateOrganizationInput,
  Organization,
  UpdateOrganizationInput,
} from "@repo/api/src/types/organization";
import { type Prisma, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { clerkService } from "@/lib/auth/clerk-service";
import { getPrismaErrorCode } from "@/lib/db-utils";

export const organizationsService = {
  toOrganization(
    organization: OrganizationPayloadRow | null
  ): Organization | null {
    return organization
      ? {
          ...organization,
          settings: organization.settings as JsonObject,
        }
      : null;
  },
  findById(id: string): Promise<OrganizationIdentity | null> {
    return withDb((db) =>
      db.organization.findUnique({
        where: { id },
        select: ORGANIZATION_IDENTITY_SELECT,
      })
    );
  },

  findByClerkId(clerkId: string): Promise<OrganizationIdentity | null> {
    return withDb((db) =>
      db.organization.findUnique({
        where: { clerkId },
        select: ORGANIZATION_IDENTITY_SELECT,
      })
    );
  },

  findBySlug(slug: string): Promise<OrganizationIdentity | null> {
    return withDb((db) =>
      db.organization.findUnique({
        where: { slug },
        select: ORGANIZATION_IDENTITY_SELECT,
      })
    );
  },

  findDetailById(id: string): Promise<Organization | null> {
    return withDb((db) =>
      db.organization.findUnique({
        where: { id },
        select: ORGANIZATION_PAYLOAD_SELECT,
      })
    ).then(this.toOrganization);
  },

  create(input: CreateOrganizationInput): Promise<Organization> {
    return withDb((db) =>
      db.organization.create({
        data: {
          clerkId: input.clerkId,
          name: input.name,
          slug: input.slug,
        },
        select: ORGANIZATION_PAYLOAD_SELECT,
      })
    ).then((organization) => this.toOrganization(organization)!);
  },

  update(
    id: string,
    input: Omit<UpdateOrganizationInput, "id">
  ): Promise<Organization | null> {
    return withDb((db) =>
      db.organization.update({
        where: { id },
        data: input,
        select: ORGANIZATION_PAYLOAD_SELECT,
      })
    ).then(this.toOrganization);
  },

  /**
   * Apply a Clerk-sourced mirror write, gated on the payload's own timestamp.
   *
   * ISS-7132: Svix delivers at-least-once and unordered, so a webhook handler
   * cannot assume the payload it holds is the newest state Clerk produced. An
   * unconditional write therefore lets a retry — or a delivery that overtook a
   * newer one — revert `name`/`slug` to an older value, and `slug` is the
   * `[orgSlug]` routing key, so that changes every URL the org's users hold.
   * `clerkUpdatedAt` is Clerk's own stamp on the last payload written here, so
   * it is the only value that orders two deliveries against each other; ours
   * (`updatedAt`) records when we wrote, on a different clock.
   *
   * The comparison lives in the `where` clause rather than in a read-then-write
   * so one statement decides it: two deliveries racing cannot both read the
   * stale value and then both write. `lt`, not `lte`, so an exact replay of an
   * already-applied delivery is a no-op — that is the dedup half of the guard.
   *
   * `clerkUpdatedAt: null` means the row has never been stamped from a Clerk
   * payload — it predates this column, or `findOrCreateByClerkId` created it
   * from a membership payload that carries no organization timestamp — so the
   * first Clerk write is accepted and stamps it.
   *
   * @returns the number of rows written: 0 when the payload was a replay or
   *          arrived out of order, and equally when no row matches `clerkId`.
   *          Callers that ran `findOrCreateByClerkId` first know the row exists
   *          and can read 0 as "rejected by the guard".
   */
  updateByClerkId(
    clerkId: string,
    input: Omit<UpdateOrganizationInput, "id">,
    clerkUpdatedAt: Date
  ): Promise<number> {
    return withDb((db) =>
      db.organization.updateMany({
        where: {
          clerkId,
          OR: [
            { clerkUpdatedAt: null },
            { clerkUpdatedAt: { lt: clerkUpdatedAt } },
          ],
        },
        data: { ...input, clerkUpdatedAt },
      })
    ).then(({ count }) => count);
  },

  deactivateByClerkId(clerkId: string): Promise<Organization | null> {
    return withDb((db) =>
      db.organization.update({
        where: { clerkId },
        data: { active: false },
        select: ORGANIZATION_PAYLOAD_SELECT,
      })
    ).then(this.toOrganization);
  },

  async findOrCreateByClerkId(
    clerkOrgId: string,
    payload?: { name: string; slug: string | null }
  ): Promise<OrganizationIdentity> {
    const existing = await organizationsService.findByClerkId(clerkOrgId);

    if (existing) {
      return existing;
    }

    let name: string;
    let slug: string;

    if (payload) {
      log.info("Organization not found, creating from webhook payload", {
        clerkOrgId,
      });
      name = payload.name;
      slug = payload.slug ?? clerkOrgId;
    } else {
      log.info("Organization not found, fetching from Clerk", { clerkOrgId });
      const clerkOrg = await clerkService.getOrganization(clerkOrgId);
      name = clerkOrg.name;
      slug = clerkOrg.slug ?? clerkOrgId;
    }

    try {
      const organization = await organizationsService.create({
        clerkId: clerkOrgId,
        name,
        slug,
      });

      log.info("Created organization from Clerk", {
        organizationId: organization.id,
        clerkOrgId,
      });

      return { id: organization.id, clerkId: organization.clerkId };
    } catch (error) {
      if (getPrismaErrorCode(error) === "P2002") {
        const retried = await organizationsService.findByClerkId(clerkOrgId);
        if (retried) {
          return retried;
        }
      }
      throw error;
    }
  },

  async isActive(id: string): Promise<boolean> {
    const row = await withDb((db) =>
      db.organization.findUnique({
        where: { id },
        select: { active: true },
      })
    );
    return row?.active === true;
  },
};

export type OrganizationIdentity = Pick<Organization, "id" | "clerkId">;

type OrganizationPayloadRow = Prisma.OrganizationGetPayload<{
  select: typeof ORGANIZATION_PAYLOAD_SELECT;
}>;

const ORGANIZATION_IDENTITY_SELECT = {
  id: true,
  clerkId: true,
} satisfies Record<keyof OrganizationIdentity, true>;

const ORGANIZATION_PAYLOAD_SELECT = {
  id: true,
  clerkId: true,
  name: true,
  slug: true,
  active: true,
  settings: true,
  searchIncludeTranscripts: true,
  createdAt: true,
  updatedAt: true,
} satisfies Record<keyof Organization, true>;

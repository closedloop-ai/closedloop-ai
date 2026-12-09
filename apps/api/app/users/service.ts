import type {
  CreateUserInput,
  UpdateUserInput,
  UpdateUserProfileFromClerkInput,
  User,
} from "@repo/api/src/types/user";
import { type Prisma, withDb } from "@repo/database";
import { refreshPeopleDisplayValuesForUser } from "@/app/custom-fields/people-display-refresh";

type UserScalarColumn =
  (typeof Prisma.UserScalarFieldEnum)[keyof typeof Prisma.UserScalarFieldEnum];

export const USER_CONTRACT_SELECT = {
  id: true,
  clerkId: true,
  organizationId: true,
  email: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
  phoneNumber: true,
  role: true,
  linearId: true,
  slackId: true,
  githubUsername: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Record<keyof User, true>;

export const USER_COLUMNS_WITHHELD_FROM_CLIENTS = [
  "onboardingChecklistDismissedAt",
  "clerkUpdatedAt",
] as const satisfies readonly UserScalarColumn[];

export const usersService = {
  /**
   * Find all users in an organization
   * @returns Only active users (filters out soft-deleted users)
   * @note Selects the public `User` contract columns only — this read is served
   *       to any API key holder via GET /users (ISS-5195).
   */
  findByOrganization(organizationId: string) {
    return withDb((db) =>
      db.user.findMany({
        where: {
          organizationId,
          active: true,
        },
        select: USER_CONTRACT_SELECT,
        orderBy: { createdAt: "desc" },
      })
    );
  },

  /**
   * Find a user by ID
   * @returns User regardless of active status (needed for authentication and admin operations)
   * @note Does NOT filter by active status - returns both active and inactive users.
   *       This is intentional to support:
   *       - Current user lookups (/api/me) for logged-in but deactivated users
   *       - Webhook processing that needs to update deactivated users
   *       - Admin operations that need to view/manage inactive users
   *       For user lists visible to end users, use findByOrganization() instead.
   * @note Selects the public `User` contract columns only — this read is served
   *       directly to clients by GET /me and GET /users/:id (ISS-5195).
   */
  findById(id: string, organizationId: string) {
    return withDb((db) =>
      db.user.findUnique({
        where: { id, organizationId },
        select: USER_CONTRACT_SELECT,
      })
    );
  },

  /**
   * Find a user by Clerk ID and organization ID
   * @returns User regardless of active status (needed for authentication flows)
   * @note Does NOT filter by active status - returns both active and inactive users.
   *       This is intentional to support authentication and webhook processing.
   *       Used by withAuth() middleware to authenticate requests from deactivated users.
   * @note Selects the public `User` contract columns only. This row is what
   *       `findOrCreateUser` returns as its declared `User`, and it becomes
   *       `AuthContext.user` on every Clerk-session route — so without the
   *       select the type was a lie and the three auth paths produced
   *       structurally different `user` objects (ISS-5195).
   */
  findByClerkIdAndOrg(clerkId: string, organizationId: string) {
    return withDb((db) =>
      db.user.findUnique({
        where: {
          clerkId_organizationId: {
            clerkId,
            organizationId,
          },
        },
        select: USER_CONTRACT_SELECT,
      })
    );
  },

  create(input: CreateUserInput) {
    return withDb((db) =>
      db.user.create({
        data: {
          clerkId: input.clerkId,
          organizationId: input.organizationId,
          email: input.email,
          firstName: input.firstName,
          lastName: input.lastName,
          avatarUrl: input.avatarUrl,
          phoneNumber: input.phoneNumber,
          role: input.role ?? "ENGINEER",
        },
      })
    );
  },

  /**
   * Create or update a user by Clerk ID and organization (used by webhooks and auth)
   * @note Uses composite unique constraint (clerkId, organizationId) for idempotency
   * @note Reactivates previously deactivated users by setting active: true
   * @note Does NOT update organizationId on existing records (composite key is immutable)
   * @note Selects the public `User` contract columns only — the other half of
   *       `findOrCreateUser`'s declared `User` return, alongside
   *       `findByClerkIdAndOrg` (ISS-5195).
   * @param clerkUpdatedAt ISS-7132: Clerk's stamp on the payload this profile
   *       came from, when the caller holds one. `user.created` does, so it is
   *       gated exactly as `updateByClerkId` is (review, whitlockk) — a replayed
   *       creation would otherwise revert what a newer `user.updated` already
   *       wrote. The other callers hold no user-level `updated_at` at all — a
   *       membership payload's `public_user_data`, a live Clerk read in
   *       `findOrCreateUser` — so their write cannot be ordered against the
   *       `user.*` stream and must not claim to be.
   *
   *       Absent a stamp the write CLEARS `clerkUpdatedAt`, and that is
   *       load-bearing: leaving a newer stamp in place while writing older
   *       columns would make the revert PERMANENT, because `updateByClerkId`
   *       would then reject the very redelivery that used to heal it. Nulling
   *       drops the ordering claim, so the next `user.updated` of any vintage
   *       is accepted, exactly as it was before the guard existed.
   */
  async upsertByClerkIdAndOrg(
    input: CreateUserInput,
    clerkUpdatedAt: Date | null = null
  ) {
    const profileFields = {
      email: input.email,
      firstName: input.firstName,
      lastName: input.lastName,
      avatarUrl: input.avatarUrl,
      phoneNumber: input.phoneNumber,
    };
    const where = {
      clerkId_organizationId: {
        clerkId: input.clerkId,
        organizationId: input.organizationId,
      },
    };
    const create = {
      clerkId: input.clerkId,
      organizationId: input.organizationId,
      ...profileFields,
      role: input.role ?? "ENGINEER",
      clerkUpdatedAt,
    };

    if (!clerkUpdatedAt) {
      const user = await withDb((db) =>
        db.user.upsert({
          where,
          create,
          update: {
            ...profileFields,
            active: true,
            clerkUpdatedAt: null,
          },
          select: USER_CONTRACT_SELECT,
        })
      );
      await refreshPeopleDisplayValuesForUser(user.id, input.organizationId);
      return user;
    }

    const user = await withDb(async (db) => {
      await db.user.upsert({
        where,
        create,
        update: { active: true },
        select: USER_CONTRACT_SELECT,
      });

      await db.user.updateMany({
        where: {
          clerkId: input.clerkId,
          organizationId: input.organizationId,
          OR: [
            { clerkUpdatedAt: null },
            { clerkUpdatedAt: { lt: clerkUpdatedAt } },
          ],
        },
        data: { ...profileFields, clerkUpdatedAt },
      });

      return db.user.findUniqueOrThrow({
        where,
        select: USER_CONTRACT_SELECT,
      });
    });
    await refreshPeopleDisplayValuesForUser(user.id, input.organizationId);
    return user;
  },

  async update(
    id: string,
    organizationId: string,
    input: Omit<UpdateUserInput, "id">
  ) {
    const user = await withDb((db) =>
      db.user.update({
        where: { id, organizationId },
        data: input,
        select: USER_CONTRACT_SELECT,
      })
    );
    if (input.firstName !== undefined || input.lastName !== undefined) {
      await refreshPeopleDisplayValuesForUser(id, organizationId);
    }
    return user;
  },

  /**
   * Update an existing user by Clerk ID (used by webhooks), gated on the
   * payload's own timestamp.
   *
   * Uses updateMany to intentionally update ALL org records for this clerkId,
   * keeping profile data (name, avatar, email) consistent across organizations.
   * Each row is gated independently, so an org whose row a newer delivery
   * already advanced keeps that value while the rest still move forward.
   *
   * ISS-7132: `clerkUpdatedAt` is Clerk's stamp on the payload — see
   * `organizationsService.updateByClerkId` for why the comparison belongs in
   * the `where` clause and why it is `lt` rather than `lte`.
   *
   * @returns the number of rows written. 0 does NOT mean "rejected as stale"
   *          here: unlike the organization mirror there is no find-or-create
   *          ahead of this call, so it equally means the user has no mirrored
   *          row in any organization yet.
   */
  async updateByClerkId(
    clerkId: string,
    input: UpdateUserProfileFromClerkInput,
    clerkUpdatedAt: Date
  ): Promise<number> {
    const { count } = await withDb((db) =>
      db.user.updateMany({
        where: {
          clerkId,
          OR: [
            { clerkUpdatedAt: null },
            { clerkUpdatedAt: { lt: clerkUpdatedAt } },
          ],
        },
        data: { ...input, clerkUpdatedAt },
      })
    );
    const rows = await withDb((db) =>
      db.user.findMany({
        where: { clerkId },
        select: { id: true, organizationId: true },
      })
    );
    for (const row of rows) {
      await refreshPeopleDisplayValuesForUser(row.id, row.organizationId);
    }
    return count;
  },

  deactivateByClerkIdAndOrg(clerkId: string, organizationId: string) {
    return withDb((db) =>
      db.user.update({
        where: {
          clerkId_organizationId: {
            clerkId,
            organizationId,
          },
        },
        data: { active: false },
        select: { id: true },
      })
    );
  },

  /**
   * Deactivate all users across all organizations for a given Clerk ID (soft delete, global)
   * @returns Every row deactivated, one per organization; empty if no users found (does not throw)
   * @note Use for Clerk webhooks that affect all user records across orgs
   */
  deactivateAllByClerkId(
    clerkId: string
  ): Promise<{ id: string; organizationId: string }[]> {
    return withDb((db) =>
      db.user.updateManyAndReturn({
        where: { clerkId },
        data: { active: false },
        select: { id: true, organizationId: true },
      })
    );
  },
};

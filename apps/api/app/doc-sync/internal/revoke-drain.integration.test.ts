import { randomUUID } from "node:crypto";
import type {
  DeletedObjectJSON,
  OrganizationMembershipJSON,
} from "@repo/auth/server";
import { DocSyncRequestKind, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { revoke } = vi.hoisted(() => ({ revoke: vi.fn() }));

vi.mock("@repo/analytics/server", () => ({
  analytics: { identify: vi.fn(), capture: vi.fn(), groupIdentify: vi.fn() },
}));

vi.mock("@/app/doc-sync/internal/internal-client", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/doc-sync/internal/internal-client")
  >()),
  docSyncInternalClient: () => ({ revoke }),
}));

import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { DOC_SYNC_REQUEST_DRAINS } from "@/app/cron/drain-doc-sync-requests/drains";
import {
  DOC_SYNC_REQUEST_FAILED_EVENT,
  DocSyncDrainOutcome,
} from "@/app/doc-sync/outbox/drain-outcome";
import { claimDueDocSyncRequests } from "@/app/doc-sync/outbox/request-queue";
import { usersService } from "@/app/users/service";
import {
  handleOrganizationDeleted,
  handleOrganizationMembershipDeleted,
  handleUserDeleted,
} from "@/app/webhooks/auth/auth-hooks";
import {
  DOC_SYNC_REVOKE_FAILED_EVENT,
  DOC_SYNC_REVOKE_THREW,
} from "./revoke-drain";
import {
  deactivateAndRecordRevokes,
  type RevokeRequestTarget,
  revokeSubjectKey,
} from "./revoke-queue";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();

const REVOKED = { ok: true, value: { closedConnections: 1 } };
const UNREACHABLE = { ok: false, failure: InternalCallFailure.Unreachable };

describeIfDb("REVOKE requests (PLN-2245 T-3.3)", () => {
  let organizationId: string;
  let organizationClerkId: string;

  beforeAll(async () => {
    organizationId = await tracker.create();
    organizationClerkId = await clerkIdOf(organizationId);
  });

  afterAll(async () => {
    await tracker.cleanup();
  });

  beforeEach(() => {
    revoke.mockReset().mockResolvedValue(REVOKED);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function clerkIdOf(id: string): Promise<string> {
    const { clerkId } = await withDb((db) =>
      db.organization.findUniqueOrThrow({
        where: { id },
        select: { clerkId: true },
      })
    );
    return clerkId;
  }

  function readRevokeRequest(target: RevokeRequestTarget) {
    return withDb((db) =>
      db.docSyncRequest.findUnique({
        where: {
          kind_subjectKey: {
            kind: DocSyncRequestKind.REVOKE,
            subjectKey: revokeSubjectKey(target),
          },
        },
        select: {
          organizationId: true,
          revokeTarget: true,
          attempts: true,
          claimedAt: true,
          lastErrorCode: true,
        },
      })
    );
  }

  async function drainAt(target: RevokeRequestTarget, now: Date) {
    const [claim] = await claimDueDocSyncRequests(1, {
      kinds: [DocSyncRequestKind.REVOKE],
      subjectKey: revokeSubjectKey(target),
      now,
    });
    if (!claim) {
      throw new Error("no due revoke request");
    }
    return DOC_SYNC_REQUEST_DRAINS[DocSyncRequestKind.REVOKE](claim);
  }

  function anHourLater() {
    return new Date(Date.now() + 3_600_000);
  }

  async function removeMemberWhileDocSyncIsDown() {
    const user = await createTestUser(organizationId);
    revoke.mockResolvedValueOnce(UNREACHABLE);
    const response = await handleOrganizationMembershipDeleted(
      membership(organizationClerkId, user.clerkId)
    );
    revoke.mockClear();
    return { response, target: { userId: user.id } };
  }

  it("records a member removal's revoke, answers 2xx when doc-sync is down, and the cron sends it once doc-sync is back (AC-011)", async () => {
    const warn = vi.spyOn(log, "warn");
    const error = vi.spyOn(log, "error");

    const { response, target } = await removeMemberWhileDocSyncIsDown();

    expect(response.status).toBe(204);
    expect(await readRevokeRequest(target)).toEqual({
      organizationId,
      revokeTarget: target,
      attempts: 1,
      claimedAt: null,
      lastErrorCode: InternalCallFailure.Unreachable,
    });
    expect(error).toHaveBeenCalledWith("Doc sync revoke failed", {
      event: DOC_SYNC_REVOKE_FAILED_EVENT,
      target,
      failure: InternalCallFailure.Unreachable,
      httpStatus: undefined,
    });
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        event: DOC_SYNC_REQUEST_FAILED_EVENT,
        kind: DocSyncRequestKind.REVOKE,
        attempts: 1,
        code: InternalCallFailure.Unreachable,
      })
    );

    expect(await drainAt(target, anHourLater())).toBe(
      DocSyncDrainOutcome.Drained
    );
    expect(revoke).toHaveBeenCalledExactlyOnceWith(target);
    expect(await readRevokeRequest(target)).toBeNull();
  });

  it("keeps retrying with no attempt cap", async () => {
    const { target } = await removeMemberWhileDocSyncIsDown();
    await withDb((db) =>
      db.docSyncRequest.update({
        where: {
          kind_subjectKey: {
            kind: DocSyncRequestKind.REVOKE,
            subjectKey: revokeSubjectKey(target),
          },
        },
        data: { attempts: 40 },
        select: { id: true },
      })
    );
    revoke.mockResolvedValueOnce({
      ok: false,
      failure: InternalCallFailure.Rejected,
      status: 503,
    });

    expect(await drainAt(target, anHourLater())).toBe(
      DocSyncDrainOutcome.Rescheduled
    );
    expect(await readRevokeRequest(target)).toMatchObject({ attempts: 41 });
  });

  it("reschedules, logging the thrown error, when the client throws", async () => {
    const { target } = await removeMemberWhileDocSyncIsDown();
    const error = vi.spyOn(log, "error");
    const thrown = new Error("boom");
    revoke.mockRejectedValueOnce(thrown);

    expect(await drainAt(target, anHourLater())).toBe(
      DocSyncDrainOutcome.Rescheduled
    );
    expect(error).toHaveBeenCalledWith("Doc sync revoke failed", {
      event: DOC_SYNC_REVOKE_FAILED_EVENT,
      target,
      failure: DOC_SYNC_REVOKE_THREW,
      error: thrown,
    });
    expect(await readRevokeRequest(target)).toMatchObject({
      attempts: 2,
      lastErrorCode: DOC_SYNC_REVOKE_THREW,
    });
  });

  it("settles unsent once the target is active again", async () => {
    const { target } = await removeMemberWhileDocSyncIsDown();
    await withDb((db) =>
      db.user.update({
        where: { id: target.userId },
        data: { active: true },
        select: { id: true },
      })
    );

    expect(await drainAt(target, anHourLater())).toBe(
      DocSyncDrainOutcome.Drained
    );
    expect(revoke).not.toHaveBeenCalled();
    expect(await readRevokeRequest(target)).toBeNull();
  });

  it("settles on a 400, which no retry can change", async () => {
    const { target } = await removeMemberWhileDocSyncIsDown();
    revoke.mockResolvedValueOnce({
      ok: false,
      failure: InternalCallFailure.Rejected,
      status: 400,
    });

    expect(await drainAt(target, anHourLater())).toBe(
      DocSyncDrainOutcome.Drained
    );
    expect(await readRevokeRequest(target)).toBeNull();
  });

  it("records one request per deactivated row when a user is deleted, each under its own organization", async () => {
    const otherOrganizationId = await tracker.create();
    const clerkId = `clerk_test_user_${randomUUID().slice(0, 12)}`;
    const first = await createTestUser(organizationId, { clerkId });
    const second = await createTestUser(otherOrganizationId, { clerkId });
    revoke.mockResolvedValue(UNREACHABLE);

    const response = await handleUserDeleted(deletedObject("user", clerkId));

    expect(response.status).toBe(204);
    expect(await readRevokeRequest({ userId: first.id })).toMatchObject({
      organizationId,
      revokeTarget: { userId: first.id },
    });
    expect(await readRevokeRequest({ userId: second.id })).toMatchObject({
      organizationId: otherOrganizationId,
      revokeTarget: { userId: second.id },
    });
  });

  it("records an organization delete's revoke, which the organization's soft delete keeps", async () => {
    const doomedId = await tracker.create();
    revoke.mockResolvedValue(UNREACHABLE);

    const response = await handleOrganizationDeleted(
      deletedObject("organization", await clerkIdOf(doomedId))
    );

    expect(response.status).toBe(204);
    expect(await readRevokeRequest({ orgId: doomedId })).toMatchObject({
      organizationId: doomedId,
      revokeTarget: { orgId: doomedId },
      attempts: 1,
    });

    revoke.mockResolvedValue(REVOKED);
    expect(await drainAt({ orgId: doomedId }, anHourLater())).toBe(
      DocSyncDrainOutcome.Drained
    );
    expect(revoke).toHaveBeenLastCalledWith({ orgId: doomedId });
  });

  it("rolls the deactivation back when its revoke cannot be recorded, so the webhook fails and is redelivered", async () => {
    const user = await createTestUser(organizationId);

    await expect(
      deactivateAndRecordRevokes(async () => {
        await usersService.deactivateByClerkIdAndOrg(
          user.clerkId,
          organizationId
        );
        return [{ organizationId: randomUUID(), target: { userId: user.id } }];
      })
    ).rejects.toThrow();

    const row = await withDb((db) =>
      db.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { active: true },
      })
    );
    expect(row.active).toBe(true);
    expect(await readRevokeRequest({ userId: user.id })).toBeNull();
  });
});

function deletedObject(object: string, id: string): DeletedObjectJSON {
  return { object, id, deleted: true };
}

function membership(
  organizationClerkId: string,
  userClerkId: string
): OrganizationMembershipJSON {
  return {
    object: "organization_membership",
    id: `orgmem_${randomUUID()}`,
    role: "org:member",
    permissions: [],
    public_metadata: {},
    created_at: 0,
    updated_at: 0,
    organization: {
      object: "organization",
      id: organizationClerkId,
      name: "Org",
      slug: "org",
      image_url: "",
      has_image: false,
      created_at: 0,
      updated_at: 0,
      public_metadata: {},
      private_metadata: {},
      max_allowed_memberships: 100,
      admin_delete_enabled: false,
      members_count: 1,
    },
    public_user_data: {
      user_id: userClerkId,
      identifier: "member@example.com",
      first_name: "Member",
      last_name: "One",
      image_url: "",
      has_image: false,
    },
  };
}

import type { OrganizationMembershipJSON } from "@repo/auth/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drainRevokeRequests } from "@/app/doc-sync/internal/revoke-drain";
import {
  type DeactivatedRevokeTarget,
  deactivateAndRecordRevokes,
} from "@/app/doc-sync/internal/revoke-queue";
import { organizationsService } from "@/app/organizations/service";
import { usersService } from "@/app/users/service";
import {
  handleOrganizationDeleted,
  handleOrganizationMembershipDeleted,
  handleUserDeleted,
} from "@/app/webhooks/auth/auth-hooks";

const { recorded } = vi.hoisted(() => ({
  recorded: [] as DeactivatedRevokeTarget[],
}));

vi.mock("@repo/analytics/server", () => ({
  analytics: { identify: vi.fn(), capture: vi.fn(), groupIdentify: vi.fn() },
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("@/app/doc-sync/internal/revoke-queue", () => ({
  deactivateAndRecordRevokes: vi.fn(),
}));

vi.mock("@/app/doc-sync/internal/revoke-drain", () => ({
  drainRevokeRequests: vi.fn(),
}));

vi.mock("@/app/organizations/service", () => ({
  organizationsService: {
    findByClerkId: vi.fn(),
    deactivateByClerkId: vi.fn(),
  },
}));

vi.mock("@/app/users/service", () => ({
  usersService: {
    deactivateAllByClerkId: vi.fn(),
    deactivateByClerkIdAndOrg: vi.fn(),
  },
}));

const ORG_ROW_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const OTHER_ORG_ROW_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5e";
const USER_ROW_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c";
const OTHER_USER_ROW_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5d";

beforeEach(() => {
  vi.clearAllMocks();
  recorded.length = 0;
  vi.mocked(deactivateAndRecordRevokes).mockImplementation(
    async (deactivate) => {
      const deactivated = await deactivate();
      recorded.push(...deactivated);
      return deactivated.map(({ target }) => target);
    }
  );
  vi.mocked(drainRevokeRequests).mockResolvedValue(undefined);
  vi.mocked(organizationsService.findByClerkId).mockResolvedValue({
    id: ORG_ROW_ID,
  } as never);
  vi.mocked(usersService.deactivateByClerkIdAndOrg).mockResolvedValue({
    id: USER_ROW_ID,
  } as never);
});

describe("organizationMembership.deleted", () => {
  it("records a revoke for the deactivated member's row in the deactivation's transaction, then drains it (PLN-2245 T-3.3)", async () => {
    const response = await handleOrganizationMembershipDeleted(membership());

    expect(response.status).toBe(204);
    expect(usersService.deactivateByClerkIdAndOrg).toHaveBeenCalledWith(
      "user_clerk",
      ORG_ROW_ID
    );
    expect(recorded).toEqual([
      { organizationId: ORG_ROW_ID, target: { userId: USER_ROW_ID } },
    ]);
    expect(drainRevokeRequests).toHaveBeenCalledExactlyOnceWith([
      { userId: USER_ROW_ID },
    ]);
  });

  it("records nothing when the member has no row (P2025)", async () => {
    vi.mocked(usersService.deactivateByClerkIdAndOrg).mockRejectedValue(
      Object.assign(new Error("not found"), { code: "P2025" })
    );

    const response = await handleOrganizationMembershipDeleted(membership());

    expect(response.status).toBe(204);
    expect(recorded).toEqual([]);
    expect(drainRevokeRequests).toHaveBeenCalledExactlyOnceWith([]);
  });

  it("rejects, so the route answers 500 and Clerk redelivers, when the revoke cannot be recorded (AC-011)", async () => {
    const failure = new Error("insert failed");
    vi.mocked(deactivateAndRecordRevokes).mockRejectedValue(failure);

    await expect(
      handleOrganizationMembershipDeleted(membership())
    ).rejects.toBe(failure);
    expect(drainRevokeRequests).not.toHaveBeenCalled();
  });
});

describe("user.deleted", () => {
  it("records a revoke for every deactivated row, each under its own organization", async () => {
    vi.mocked(usersService.deactivateAllByClerkId).mockResolvedValue([
      { id: USER_ROW_ID, organizationId: ORG_ROW_ID },
      { id: OTHER_USER_ROW_ID, organizationId: OTHER_ORG_ROW_ID },
    ]);

    const response = await handleUserDeleted({
      object: "user",
      id: "user_clerk",
      deleted: true,
    });

    expect(response.status).toBe(204);
    expect(recorded).toEqual([
      { organizationId: ORG_ROW_ID, target: { userId: USER_ROW_ID } },
      {
        organizationId: OTHER_ORG_ROW_ID,
        target: { userId: OTHER_USER_ROW_ID },
      },
    ]);
    expect(drainRevokeRequests).toHaveBeenCalledExactlyOnceWith([
      { userId: USER_ROW_ID },
      { userId: OTHER_USER_ROW_ID },
    ]);
  });

  it("rejects when the revokes cannot be recorded (AC-011)", async () => {
    vi.mocked(deactivateAndRecordRevokes).mockRejectedValue(
      new Error("insert failed")
    );

    await expect(
      handleUserDeleted({ object: "user", id: "user_clerk", deleted: true })
    ).rejects.toThrow("insert failed");
    expect(drainRevokeRequests).not.toHaveBeenCalled();
  });
});

describe("organization.deleted", () => {
  it("records a revoke for the deactivated organization", async () => {
    vi.mocked(organizationsService.deactivateByClerkId).mockResolvedValue({
      id: ORG_ROW_ID,
    } as never);

    const response = await handleOrganizationDeleted({
      object: "organization",
      id: "org_clerk",
      deleted: true,
    });

    expect(response.status).toBe(204);
    expect(recorded).toEqual([
      { organizationId: ORG_ROW_ID, target: { orgId: ORG_ROW_ID } },
    ]);
    expect(drainRevokeRequests).toHaveBeenCalledExactlyOnceWith([
      { orgId: ORG_ROW_ID },
    ]);
  });

  it("records nothing when no organization was deactivated", async () => {
    vi.mocked(organizationsService.deactivateByClerkId).mockResolvedValue(null);

    const response = await handleOrganizationDeleted({
      object: "organization",
      id: "org_clerk",
      deleted: true,
    });

    expect(response.status).toBe(204);
    expect(recorded).toEqual([]);
  });

  it("rejects when the revoke cannot be recorded (AC-011)", async () => {
    vi.mocked(deactivateAndRecordRevokes).mockRejectedValue(
      new Error("insert failed")
    );

    await expect(
      handleOrganizationDeleted({
        object: "organization",
        id: "org_clerk",
        deleted: true,
      })
    ).rejects.toThrow("insert failed");
    expect(drainRevokeRequests).not.toHaveBeenCalled();
  });
});

function membership(): OrganizationMembershipJSON {
  return {
    object: "organization_membership",
    id: "orgmem_clerk",
    role: "org:member",
    permissions: [],
    public_metadata: {},
    created_at: 0,
    updated_at: 0,
    organization: {
      object: "organization",
      id: "org_clerk",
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
      user_id: "user_clerk",
      identifier: "member@example.com",
      first_name: "Member",
      last_name: "One",
      image_url: "",
      has_image: false,
    },
  };
}

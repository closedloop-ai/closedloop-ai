import { beforeEach, describe, expect, it, vi } from "vitest";

let mockAuthContext: import("@/lib/auth/with-auth").AuthContext;

const mocks = vi.hoisted(() => ({
  getOrganizationMembershipRole: vi.fn(),
  frustrationSettingService: {
    isFrustrationEnabled: vi.fn(),
    setFrustrationEnabled: vi.fn(),
  },
  organizationsService: {
    findById: vi.fn(),
    findBySlug: vi.fn(),
    findDetailById: vi.fn(),
    update: vi.fn(),
  },
  updateClerkOrganization: vi.fn(),
}));

vi.mock("@repo/observability/log", async () => {
  const { createLogMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createLogMockModule();
});

vi.mock("@/lib/auth/clerk-service", () => ({
  clerkService: {
    getOrganizationMembershipRole: mocks.getOrganizationMembershipRole,
    updateOrganization: mocks.updateClerkOrganization,
  },
}));

vi.mock("@/lib/auth/with-auth", () => ({
  withAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: unknown, context?: { params: Promise<unknown> }) =>
      handler(mockAuthContext, request, context?.params),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: unknown, context?: { params: Promise<unknown> }) =>
      handler(mockAuthContext, request, context?.params),
}));

vi.mock("@/app/settings/frustration-setting-service", () => ({
  frustrationSettingService: mocks.frustrationSettingService,
}));

vi.mock("@/app/organizations/service", () => ({
  organizationsService: mocks.organizationsService,
}));

import {
  ADMIN_GATE_CLERK_ORG_ID,
  ADMIN_GATE_CLERK_USER_ID,
  ADMIN_GATE_ORG_ROW,
  buildAdminGateInvocations,
} from "@/__tests__/support/auth/admin-gate-routes.test-fixtures";
import {
  ClerkOrgRoleFixture,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import { PUT as putOrganization } from "@/app/organizations/[id]/route";
import { PUT as putFrustration } from "@/app/settings/frustration/route";

mockAuthContext = createTestAuthContext({
  clerkOrgId: ADMIN_GATE_CLERK_ORG_ID,
  clerkUserId: ADMIN_GATE_CLERK_USER_ID,
});

const ROLE_UNRESOLVED_WIRE_CODE = "role_unresolved";

type AdminGate = {
  name: string;
  invoke: () => Promise<Response>;
  gatedEffect: () => ReturnType<typeof vi.fn>;
};

const SHARED_GATE_EFFECTS: Record<string, () => ReturnType<typeof vi.fn>> = {
  "PUT /settings/frustration": () =>
    mocks.frustrationSettingService.setFrustrationEnabled,
  "PUT /organizations/[id] (admin-only field)": () =>
    mocks.organizationsService.update,
  "PUT /organizations/[id] (slug change)": () =>
    mocks.organizationsService.update,
};

const adminGates: AdminGate[] = [
  ...buildAdminGateInvocations({
    putOrganization,
    putFrustration,
  }).map(({ name, invoke }) => ({
    name,
    invoke,
    gatedEffect: SHARED_GATE_EFFECTS[name],
  })),
];

describe("admin-gated routes — unresolved role is not a denial", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.organizationsService.findById.mockResolvedValue(ADMIN_GATE_ORG_ROW);
    mocks.organizationsService.findDetailById.mockResolvedValue(
      ADMIN_GATE_ORG_ROW
    );
    mocks.organizationsService.findBySlug.mockResolvedValue(null);
    mocks.organizationsService.update.mockResolvedValue(ADMIN_GATE_ORG_ROW);
    mocks.updateClerkOrganization.mockResolvedValue({
      id: ADMIN_GATE_CLERK_ORG_ID,
    });
  });

  it.each(adminGates)(
    "answers 503 role_unresolved, never 403, when Clerk throws on $name",
    async ({ invoke, gatedEffect }) => {
      mocks.getOrganizationMembershipRole.mockRejectedValue(
        new Error("clerk unreachable")
      );

      const response = await invoke();

      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toMatchObject({
        success: false,
        code: ROLE_UNRESOLVED_WIRE_CODE,
      });
      expect(gatedEffect()).not.toHaveBeenCalled();
    }
  );

  it.each(adminGates)(
    "keeps 403 for a resolved unprivileged role on $name",
    async ({ invoke, gatedEffect }) => {
      mocks.getOrganizationMembershipRole.mockResolvedValue(
        ClerkOrgRoleFixture.Member
      );

      const response = await invoke();

      expect(response.status).toBe(403);
      expect(gatedEffect()).not.toHaveBeenCalled();
    }
  );
});

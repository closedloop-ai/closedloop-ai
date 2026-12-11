import type { User } from "@repo/api/src/types/user";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  findOrCreateUser: vi.fn(),
  resolveOrgHeader: vi.fn(),
  getOrganizationMembershipRole: vi.fn(),
  logFlush: vi.fn(async () => undefined),
  logWarn: vi.fn(),
  frustrationSettingService: {
    isFrustrationEnabled: vi.fn(),
    setFrustrationEnabled: vi.fn(),
  },
}));

vi.mock("@repo/auth/server", () => ({ auth: mocks.auth }));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: vi.fn(),
    flush: mocks.logFlush,
    info: vi.fn(),
    warn: mocks.logWarn,
  },
}));

vi.mock("@vercel/functions", () => ({
  waitUntil: (promise: Promise<unknown>) => promise,
}));

vi.mock("@/lib/auth/find-or-create-user", () => ({
  findOrCreateUser: mocks.findOrCreateUser,
}));

vi.mock("@/lib/auth/resolve-org-header", () => ({
  resolveOrgHeader: mocks.resolveOrgHeader,
}));

vi.mock("@/lib/auth/clerk-service", () => ({
  clerkService: {
    getOrganizationMembershipRole: mocks.getOrganizationMembershipRole,
  },
}));

vi.mock("@/app/settings/frustration-setting-service", () => ({
  frustrationSettingService: mocks.frustrationSettingService,
}));

import { ClerkOrgRoleFixture } from "@/__tests__/utils/auth-helpers";
import { PUT as putFrustration } from "@/app/settings/frustration/route";
import { orgAdminDenialThrottle } from "@/lib/observability/admin-denial-telemetry";

const ORG_ID = "org-1";
const CLERK_ORG_ID = "clerk-org-1";
const CLERK_USER_ID = "clerk-user-1";

const MEMBER: User = {
  id: "user-1",
  clerkId: CLERK_USER_ID,
  organizationId: ORG_ID,
  email: "member@example.test",
  firstName: "Member",
  lastName: "User",
  avatarUrl: null,
  phoneNumber: null,
  role: "ENGINEER",
  linearId: null,
  slackId: null,
  githubUsername: null,
  active: true,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const NO_PARAMS = { params: Promise.resolve({}) };

function settingsRequest(
  path: string,
  method: string,
  body?: unknown
): NextRequest {
  return new NextRequest(`http://localhost:3002${path}`, {
    method,
    ...(body === undefined
      ? {}
      : {
          body: JSON.stringify(body),
          headers: { "content-type": "application/json" },
        }),
  });
}

const denialSites = [
  {
    name: "PUT /settings/frustration",
    invoke: () =>
      putFrustration(
        settingsRequest("/settings/frustration", "PUT", {
          calculateSessionFrustration: true,
        }),
        NO_PARAMS
      ),
  },
];

describe("settings admin denials — terminal flush (ISS-7350)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    orgAdminDenialThrottle.clear();
    mocks.auth.mockResolvedValue({
      userId: CLERK_USER_ID,
      orgId: CLERK_ORG_ID,
      orgRole: "org:member",
    });
    mocks.resolveOrgHeader.mockResolvedValue({
      kind: "session",
      clerkOrgId: CLERK_ORG_ID,
      orgRole: "org:member",
    });
    mocks.findOrCreateUser.mockResolvedValue(MEMBER);
    mocks.getOrganizationMembershipRole.mockResolvedValue(
      ClerkOrgRoleFixture.Member
    );
  });

  it.each(denialSites)(
    "flushes the denial exactly once, through the auth wrapper, at $name",
    async ({ invoke }) => {
      const response = await invoke();

      expect(response.status).toBe(403);
      expect(mocks.logWarn).toHaveBeenCalledTimes(1);
      expect(mocks.logFlush).toHaveBeenCalledTimes(1);
    }
  );

  it("still flushes once when the denial emission is throttled away", async () => {
    await denialSites[0].invoke();
    mocks.logWarn.mockClear();
    mocks.logFlush.mockClear();

    const response = await denialSites[0].invoke();

    expect(response.status).toBe(403);
    expect(mocks.logWarn).not.toHaveBeenCalled();
    expect(mocks.logFlush).toHaveBeenCalledTimes(1);
  });
});

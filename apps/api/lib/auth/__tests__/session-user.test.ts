import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/auth/server", () => ({
  auth: vi.fn(),
}));

vi.mock("@/lib/auth/find-or-create-user", () => ({
  findOrCreateUser: vi.fn(),
}));

import { auth } from "@repo/auth/server";
import { createTestAuthContext } from "@/__tests__/utils/auth-helpers";
import { findOrCreateUser } from "@/lib/auth/find-or-create-user";
import { resolveSessionUser } from "@/lib/auth/session-user";

const CLERK_USER_ID = "user_x";
const CLERK_ORG_ID = "org_x";

const mockAuth = vi.mocked(auth);
const mockFindOrCreateUser = vi.mocked(findOrCreateUser);

const activeUser = createTestAuthContext().user;

function stubSession(userId: string | null, orgId: string | null) {
  mockAuth.mockResolvedValue({ userId, orgId } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resolveSessionUser", () => {
  it("returns null without a lookup when there is no Clerk session at all", async () => {
    stubSession(null, null);

    await expect(resolveSessionUser()).resolves.toBeNull();
    expect(mockFindOrCreateUser).not.toHaveBeenCalled();
  });

  it("returns null without a lookup when the org is missing", async () => {
    stubSession(CLERK_USER_ID, null);

    await expect(resolveSessionUser()).resolves.toBeNull();
    expect(mockFindOrCreateUser).not.toHaveBeenCalled();
  });

  it("returns null without a lookup when the user is missing", async () => {
    stubSession(null, CLERK_ORG_ID);

    await expect(resolveSessionUser()).resolves.toBeNull();
    expect(mockFindOrCreateUser).not.toHaveBeenCalled();
  });

  it("returns null for a resolved but inactive user, having performed the lookup", async () => {
    stubSession(CLERK_USER_ID, CLERK_ORG_ID);
    mockFindOrCreateUser.mockResolvedValue({ ...activeUser, active: false });

    await expect(resolveSessionUser()).resolves.toBeNull();
    expect(mockFindOrCreateUser).toHaveBeenCalledWith(
      CLERK_USER_ID,
      CLERK_ORG_ID
    );
    expect(mockFindOrCreateUser).toHaveBeenCalledTimes(1);
  });

  it("returns null for a null lookup result, having performed the lookup", async () => {
    stubSession(CLERK_USER_ID, CLERK_ORG_ID);
    mockFindOrCreateUser.mockResolvedValue(null);

    await expect(resolveSessionUser()).resolves.toBeNull();
    expect(mockFindOrCreateUser).toHaveBeenCalledTimes(1);
  });

  it("returns the resolved context with both Clerk ids echoed", async () => {
    stubSession(CLERK_USER_ID, CLERK_ORG_ID);
    mockFindOrCreateUser.mockResolvedValue(activeUser);

    await expect(resolveSessionUser()).resolves.toEqual({
      user: activeUser,
      clerkUserId: CLERK_USER_ID,
      clerkOrgId: CLERK_ORG_ID,
    });
    expect(mockFindOrCreateUser).toHaveBeenCalledTimes(1);
  });

  it("propagates a failed session lookup instead of reporting it as signed out", async () => {
    mockAuth.mockRejectedValue(new Error("clerk unavailable"));

    await expect(resolveSessionUser()).rejects.toThrow("clerk unavailable");
    expect(mockFindOrCreateUser).not.toHaveBeenCalled();
  });

  it("propagates a failed user lookup instead of reporting it as signed out", async () => {
    stubSession(CLERK_USER_ID, CLERK_ORG_ID);
    mockFindOrCreateUser.mockRejectedValue(new Error("database unavailable"));

    await expect(resolveSessionUser()).rejects.toThrow("database unavailable");
  });
});

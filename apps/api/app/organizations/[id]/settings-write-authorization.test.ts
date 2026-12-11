import { SESSION_FRUSTRATION_SETTING_KEY } from "@repo/api/src/types/settings";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authContext: {
    authMethod: "session",
    clerkOrgId: "clerk-org-1",
    clerkUserId: "clerk-user-1",
    user: {
      id: "user-1",
      clerkId: "clerk-user-1",
      organizationId: "org-1",
    },
  },
  clerkUpdateOrganization: vi.fn(),
  getOrgAdminStatus: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  organizationsService: {
    findById: vi.fn(),
    findBySlug: vi.fn(),
    findDetailById: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock("@/lib/auth/with-auth", () => ({
  withAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, context: { params: Promise<{ id: string }> }) =>
      handler(mocks.authContext, request, context.params),
}));

vi.mock("@/lib/auth/clerk-service", () => ({
  clerkService: {
    updateOrganization: mocks.clerkUpdateOrganization,
  },
}));

vi.mock("@/lib/auth/org-admin", () => ({
  getOrgAdminStatus: mocks.getOrgAdminStatus,
}));

vi.mock("@repo/observability/error", () => ({
  parseError: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: mocks.logError,
    flush: vi.fn().mockResolvedValue(undefined),
    info: vi.fn(),
    warn: mocks.logWarn,
  },
}));

vi.mock("@vercel/functions", () => ({
  waitUntil: vi.fn(),
}));

vi.mock("../service", () => ({
  organizationsService: mocks.organizationsService,
}));

import { orgAdminDenialThrottle } from "@/lib/observability/admin-denial-telemetry";
import { PUT } from "./route";

const ORG_ID = "org-1";
const STORED_SETTINGS = {
  calculateSessionFrustration: true,
  maxConcurrentLoops: 25,
};
const PARTIAL_SETTINGS_BODY = { maxConcurrentLoops: 25 };
const BASE_ORGANIZATION = {
  active: true,
  clerkId: "clerk-org-1",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  id: ORG_ID,
  name: "Acme",
  searchIncludeTranscripts: false,
  settings: STORED_SETTINGS,
  slug: "acme",
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

describe("PUT /organizations/[id] settings authorization (ISS-7121)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authContext.user.organizationId = ORG_ID;
    mocks.organizationsService.findById.mockResolvedValue(BASE_ORGANIZATION);
    mocks.organizationsService.findDetailById.mockResolvedValue(
      BASE_ORGANIZATION
    );
    mocks.organizationsService.findBySlug.mockResolvedValue(null);
    mocks.organizationsService.update.mockResolvedValue(BASE_ORGANIZATION);
    mocks.getOrgAdminStatus.mockResolvedValue({
      isAdmin: false,
      reason: "not_admin",
    });
    mocks.clerkUpdateOrganization.mockResolvedValue({ id: "clerk-org-1" });
  });

  it("refuses a settings write from a non-admin member", async () => {
    const response = await putOrganization({ settings: PARTIAL_SETTINGS_BODY });

    expect(response.status).toBe(403);
    expect(mocks.getOrgAdminStatus).toHaveBeenCalledWith(
      "clerk-org-1",
      "clerk-user-1"
    );
    expect(mocks.organizationsService.update).not.toHaveBeenCalled();
  });

  it("refuses the same non-admin member on the admin-gated privacy toggle", async () => {
    const response = await putOrganization({ searchIncludeTranscripts: true });

    expect(response.status).toBe(403);
    expect(mocks.getOrgAdminStatus).toHaveBeenCalledWith(
      "clerk-org-1",
      "clerk-user-1"
    );
    expect(mocks.organizationsService.update).not.toHaveBeenCalled();
  });

  it("refuses a non-admin on the key that PUT /settings/frustration admin-gates", async () => {
    const response = await putOrganization({
      settings: { [SESSION_FRUSTRATION_SETTING_KEY]: true },
    });

    expect(response.status).toBe(403);
    expect(mocks.organizationsService.update).not.toHaveBeenCalled();
  });

  it("refuses a non-admin settings write that would empty the blob entirely", async () => {
    const response = await putOrganization({ settings: {} });

    expect(response.status).toBe(403);
    expect(mocks.organizationsService.update).not.toHaveBeenCalled();
  });

  describe("admin caller", () => {
    beforeEach(() => {
      mocks.getOrgAdminStatus.mockResolvedValue({
        isAdmin: true,
        reason: "admin",
      });
    });

    it("still accepts a settings write from an org admin", async () => {
      const response = await putOrganization({
        settings: PARTIAL_SETTINGS_BODY,
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.success).toBe(true);
      expect(mocks.organizationsService.update).toHaveBeenCalledWith(ORG_ID, {
        settings: PARTIAL_SETTINGS_BODY,
      });
    });

    it("forwards the admin's settings object verbatim, without merging the stored blob", async () => {
      const response = await putOrganization({
        settings: PARTIAL_SETTINGS_BODY,
      });

      expect(response.status).toBe(200);
      const [, updateInput] = mocks.organizationsService.update.mock.calls[0];
      expect(updateInput.settings).toEqual(PARTIAL_SETTINGS_BODY);
      expect(mocks.organizationsService.findDetailById).not.toHaveBeenCalled();
    });

    it("forwards an empty settings object verbatim rather than treating it as absent", async () => {
      const response = await putOrganization({ settings: {} });

      expect(response.status).toBe(200);
      expect(mocks.organizationsService.update).toHaveBeenCalledWith(ORG_ID, {
        settings: {},
      });
    });
  });
});

describe("PUT /organizations/[id] admin-denial telemetry (ISS-7200)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    orgAdminDenialThrottle.clear();
    mocks.authContext.user.organizationId = ORG_ID;
    mocks.organizationsService.findById.mockResolvedValue(BASE_ORGANIZATION);
    mocks.organizationsService.findDetailById.mockResolvedValue(
      BASE_ORGANIZATION
    );
    mocks.organizationsService.findBySlug.mockResolvedValue(null);
    mocks.organizationsService.update.mockResolvedValue(BASE_ORGANIZATION);
    mocks.getOrgAdminStatus.mockResolvedValue({
      isAdmin: false,
      reason: "not_admin",
    });
    mocks.clerkUpdateOrganization.mockResolvedValue({ id: "clerk-org-1" });
  });

  it("emits a denial signal carrying the sibling route's fields", async () => {
    const response = await putOrganization({ settings: PARTIAL_SETTINGS_BODY });

    expect(response.status).toBe(403);
    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
    const [, payload] = mocks.logWarn.mock.calls[0];
    expect(payload).toMatchObject({
      clerkOrgId: "clerk-org-1",
      clerkUserId: "clerk-user-1",
      reason: "not_admin",
      method: "PUT",
      route: "/organizations/[id]",
      gate: "admin_only_field",
    });
  });

  it("tags the OTHER admin gate on this route distinctly", async () => {
    mocks.organizationsService.findDetailById.mockResolvedValue({
      ...BASE_ORGANIZATION,
      slug: "acme",
    });

    const response = await putOrganization({ slug: "renamed-acme" });

    expect(response.status).toBe(403);
    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
    const [, payload] = mocks.logWarn.mock.calls[0];
    expect(payload.gate).toBe("slug_change");
    expect(payload.fields).toEqual(["slug"]);
  });

  it("names the attempted field, so a refused policy-blob write is distinguishable", async () => {
    await putOrganization({ settings: PARTIAL_SETTINGS_BODY });

    const [, payload] = mocks.logWarn.mock.calls[0];
    expect(payload.fields).toEqual(["settings"]);
  });

  it("carries the denied VALUE nowhere in the record", async () => {
    await putOrganization({ settings: { maxConcurrentLoops: 4321 } });

    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mocks.logWarn.mock.calls[0])).not.toContain("4321");
  });

  it.each([
    { field: "searchIncludeTranscripts", value: true },
    { field: "settings", value: { maxConcurrentLoops: 7 } },
  ])(
    "emits the denial for the gated field $field, not only for settings",
    async ({ field, value }) => {
      const response = await putOrganization({ [field]: value });

      expect(response.status).toBe(403);
      expect(mocks.logWarn).toHaveBeenCalledTimes(1);
      const [, payload] = mocks.logWarn.mock.calls[0];
      expect(payload.fields).toEqual([field]);
    }
  );

  it("reports the resolved denial reason rather than a fixed string", async () => {
    mocks.getOrgAdminStatus.mockResolvedValue({
      isAdmin: false,
      reason: "provider_error",
    });

    await putOrganization({ settings: PARTIAL_SETTINGS_BODY });

    const [, payload] = mocks.logWarn.mock.calls[0];
    expect(payload.reason).toBe("provider_error");
  });

  it.each([{ reason: "not_admin" }, { reason: "provider_error" }])(
    "never asserts non-admin activity in the message, on reason $reason",
    async ({ reason }) => {
      mocks.getOrgAdminStatus.mockResolvedValue({ isAdmin: false, reason });

      await putOrganization({ settings: PARTIAL_SETTINGS_BODY });

      const [message, payload] = mocks.logWarn.mock.calls[0];
      expect(message).not.toContain("non-admin");
      expect(payload.reason).toBe(reason);
    }
  );

  it("keeps emitting on a provider outage, not only on a confirmed non-admin", async () => {
    mocks.getOrgAdminStatus.mockResolvedValue({
      isAdmin: false,
      reason: "provider_error",
    });

    const response = await putOrganization({ settings: PARTIAL_SETTINGS_BODY });

    expect(response.status).toBe(503);
    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
  });

  it("stays silent when the admin caller is allowed through", async () => {
    mocks.getOrgAdminStatus.mockResolvedValue({
      isAdmin: true,
      reason: "admin",
    });

    const response = await putOrganization({ settings: PARTIAL_SETTINGS_BODY });

    expect(response.status).toBe(200);
    expect(mocks.logWarn).not.toHaveBeenCalled();
  });

  it("stays silent on a body that names no admin-only field", async () => {
    const response = await putOrganization({ name: "Renamed" });

    expect(response.status).toBe(200);
    expect(mocks.logWarn).not.toHaveBeenCalled();
    expect(mocks.getOrgAdminStatus).not.toHaveBeenCalled();
  });
});

describe("PUT /organizations/[id] admin-denial emission bounds (#5485)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-20T00:00:00Z"));
    vi.clearAllMocks();
    orgAdminDenialThrottle.clear();
    mocks.authContext.user.organizationId = ORG_ID;
    mocks.organizationsService.findById.mockResolvedValue(BASE_ORGANIZATION);
    mocks.organizationsService.findDetailById.mockResolvedValue(
      BASE_ORGANIZATION
    );
    mocks.organizationsService.findBySlug.mockResolvedValue(null);
    mocks.organizationsService.update.mockResolvedValue(BASE_ORGANIZATION);
    mocks.getOrgAdminStatus.mockResolvedValue({
      isAdmin: false,
      reason: "not_admin",
    });
    mocks.clerkUpdateOrganization.mockResolvedValue({ id: "clerk-org-1" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("emits one line however many times the member replays the denial", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await putOrganization({ settings: PARTIAL_SETTINGS_BODY });
    }

    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
  });

  it("still refuses every replayed request the emission suppressed", async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await putOrganization({
        settings: PARTIAL_SETTINGS_BODY,
      });
      statuses.push(response.status);
    }

    expect(statuses).toEqual([403, 403, 403, 403, 403]);
    expect(mocks.organizationsService.update).not.toHaveBeenCalled();
  });

  it("rolls the suppressed denials up when the next window opens", async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await putOrganization({ settings: PARTIAL_SETTINGS_BODY });
    }
    vi.setSystemTime(new Date("2026-08-20T00:05:00Z"));

    await putOrganization({ settings: PARTIAL_SETTINGS_BODY });

    const rollup = mocks.logWarn.mock.calls.find(
      ([, payload]) => payload.aggregated === true
    );
    expect(rollup).toBeDefined();
    expect(rollup?.[1]).toMatchObject({
      occurrences: 2,
      flushedBy: "window",
      gate: "admin_only_field",
      reason: "not_admin",
    });
    const total = mocks.logWarn.mock.calls.reduce(
      (sum, [, payload]) => sum + (payload.occurrences as number),
      0
    );
    expect(total).toBe(4);
  });

  it("keys the budget per gate, so one spent gate cannot silence the other", async () => {
    await putOrganization({ settings: PARTIAL_SETTINGS_BODY });
    mocks.logWarn.mockClear();

    const response = await putOrganization({ slug: "renamed-acme" });

    expect(response.status).toBe(403);
    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
    expect(mocks.logWarn.mock.calls[0][1]).toMatchObject({
      gate: "slug_change",
    });
  });

  it("keys the budget per org, so one org cannot silence another", async () => {
    await putOrganization({ settings: PARTIAL_SETTINGS_BODY });
    mocks.logWarn.mockClear();
    mocks.authContext.clerkOrgId = "clerk-org-2";

    try {
      await putOrganization({ settings: PARTIAL_SETTINGS_BODY });

      expect(mocks.logWarn).toHaveBeenCalledTimes(1);
      expect(mocks.logWarn.mock.calls[0][1]).toMatchObject({
        clerkOrgId: "clerk-org-2",
      });
    } finally {
      mocks.authContext.clerkOrgId = "clerk-org-1";
    }
  });
});

function putOrganization(body: Record<string, unknown>): Promise<Response> {
  const request = new NextRequest(
    `http://localhost:3002/organizations/${ORG_ID}`,
    {
      method: "PUT",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }
  );
  return PUT(request, { params: Promise.resolve({ id: ORG_ID }) });
}

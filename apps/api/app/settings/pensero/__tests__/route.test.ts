import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG_ID = "org-1";
const VALID_TOKEN = "tk_public:sk_secret9876";
const TOKEN_LAST_FOUR = "9876";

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
  getOrganizationMembershipRole: vi.fn(),
  isRolloutEnabled: vi.fn(),
  service: {
    getOrgCredentialInfo: vi.fn(),
    setOrgCredential: vi.fn(),
    removeOrgCredential: vi.fn(),
  },
}));

vi.mock("@/lib/auth/with-auth", () => ({
  withAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest) =>
      handler(mocks.authContext, request),
}));

vi.mock("@/lib/auth/clerk-service", () => ({
  clerkService: {
    getOrganizationMembershipRole: mocks.getOrganizationMembershipRole,
  },
}));

vi.mock("../../pensero-integration-service", () => ({
  penseroIntegrationService: mocks.service,
}));

vi.mock("../pensero-rollout-feature", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pensero-rollout-feature")>()),
  isPenseroIntegrationRolloutEnabled: mocks.isRolloutEnabled,
}));

import {
  PENSERO_INTEGRATION_PATH,
  PenseroRouteErrorCode,
} from "@repo/api/src/types/pensero-integration";
import {
  DEFAULT_PENSERO_BASE_URL,
  PENSERO_DELIVERY_PATH,
} from "@repo/pensero/credential";
import { ClerkOrgRoleFixture } from "@/__tests__/utils/auth-helpers";
import { DELETE, GET, PUT } from "../route";

const DOUBLED_BASE = `${DEFAULT_PENSERO_BASE_URL}${PENSERO_DELIVERY_PATH}`;
const TENANT_BASE = "https://tenant.example/private/customer-42";

type RouteArgs = [NextRequest, { params: Promise<Record<string, string>> }];

function routeContext(): { params: Promise<Record<string, string>> } {
  return { params: Promise.resolve({}) };
}

function putRequest(body: unknown): RouteArgs {
  return [
    new NextRequest(`http://localhost${PENSERO_INTEGRATION_PATH}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    routeContext(),
  ];
}

function deleteRequest(): RouteArgs {
  return [
    new NextRequest(`http://localhost${PENSERO_INTEGRATION_PATH}`, {
      method: "DELETE",
    }),
    routeContext(),
  ];
}

function getRequest(): RouteArgs {
  return [
    new NextRequest(`http://localhost${PENSERO_INTEGRATION_PATH}`),
    routeContext(),
  ];
}

const STORED_TEAMS = ["Engineering"];

const STORED_INFO = {
  isSet: true,
  lastFour: TOKEN_LAST_FOUR,
  baseUrl: null,
  teamIdentifiers: STORED_TEAMS,
  setAt: new Date("2026-01-01T00:00:00.000Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getOrganizationMembershipRole.mockResolvedValue(
    ClerkOrgRoleFixture.Admin
  );
  mocks.isRolloutEnabled.mockResolvedValue(true);
  mocks.service.getOrgCredentialInfo.mockResolvedValue(STORED_INFO);
  mocks.service.setOrgCredential.mockResolvedValue(STORED_INFO);
  mocks.service.removeOrgCredential.mockResolvedValue(undefined);
});

describe("the rollout flag gates the write, and only the write", () => {
  it("refuses PUT for an admin outside the rollout, and does not persist", async () => {
    mocks.isRolloutEnabled.mockResolvedValue(false);

    const response = await PUT(...putRequest({ token: VALID_TOKEN }));

    expect(response.status).toBe(403);
    expect(mocks.service.setOrgCredential).not.toHaveBeenCalled();
  });

  it("distinguishes the rollout refusal from the authorization refusal", async () => {
    mocks.isRolloutEnabled.mockResolvedValue(false);

    const rolloutRefusal = await PUT(...putRequest({ token: VALID_TOKEN }));
    const rolloutBody = await rolloutRefusal.json();
    expect(rolloutBody.code).toBe(PenseroRouteErrorCode.RolloutDisabled);

    mocks.isRolloutEnabled.mockResolvedValue(true);
    mocks.getOrganizationMembershipRole.mockResolvedValue(
      ClerkOrgRoleFixture.Member
    );

    const adminRefusal = await PUT(...putRequest({ token: VALID_TOKEN }));
    expect(adminRefusal.status).toBe(403);
    const adminBody = await adminRefusal.json();
    expect(adminBody.code).not.toBe(PenseroRouteErrorCode.RolloutDisabled);
  });

  it("checks authorization BEFORE the rollout, so a flag outage cannot decide a 403", async () => {
    mocks.getOrganizationMembershipRole.mockResolvedValue(
      ClerkOrgRoleFixture.Member
    );

    await PUT(...putRequest({ token: VALID_TOKEN }));

    expect(mocks.isRolloutEnabled).not.toHaveBeenCalled();
  });

  it("still lets an admin outside the rollout REVOKE a stored credential", async () => {
    mocks.isRolloutEnabled.mockResolvedValue(false);

    const response = await DELETE(...deleteRequest());

    expect(response.status).toBe(200);
    expect(mocks.service.removeOrgCredential).toHaveBeenCalledTimes(1);
  });

  it("still reports a stored credential to a member outside the rollout", async () => {
    mocks.isRolloutEnabled.mockResolvedValue(false);

    const response = await GET(...getRequest());

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.isSet).toBe(true);
  });
});

describe("PUT /settings/pensero authorization", () => {
  it("admits an org admin and persists the credential", async () => {
    const response = await PUT(...putRequest({ token: VALID_TOKEN }));

    expect(response.status).toBe(200);
    expect(mocks.service.setOrgCredential).toHaveBeenCalledTimes(1);
  });

  it("refuses a non-admin and does not persist", async () => {
    mocks.getOrganizationMembershipRole.mockResolvedValue(
      ClerkOrgRoleFixture.Member
    );

    const response = await PUT(...putRequest({ token: VALID_TOKEN }));

    expect(response.status).toBe(403);
    expect(mocks.service.setOrgCredential).not.toHaveBeenCalled();
  });

  it("refuses when the role provider errors, rather than failing open", async () => {
    mocks.getOrganizationMembershipRole.mockRejectedValue(
      new Error("clerk unreachable")
    );

    const response = await PUT(...putRequest({ token: VALID_TOKEN }));

    expect(response.status).toBe(503);
    expect(response.status).not.toBe(403);
    expect(mocks.service.setOrgCredential).not.toHaveBeenCalled();
  });
});

describe("DELETE /settings/pensero authorization", () => {
  it("admits an org admin and removes the credential", async () => {
    const response = await DELETE(...deleteRequest());

    expect(response.status).toBe(200);
    expect(mocks.service.removeOrgCredential).toHaveBeenCalledWith(ORG_ID);
  });

  it("refuses a non-admin and does not remove", async () => {
    mocks.getOrganizationMembershipRole.mockResolvedValue(
      ClerkOrgRoleFixture.Member
    );

    const response = await DELETE(...deleteRequest());

    expect(response.status).toBe(403);
    expect(mocks.service.removeOrgCredential).not.toHaveBeenCalled();
  });
});

describe("org scoping at the route boundary", () => {
  it("writes against the session's organization, not anything in the body", async () => {
    await PUT(
      ...putRequest({ token: VALID_TOKEN, organizationId: "org-somebody-else" })
    );

    expect(mocks.service.setOrgCredential).toHaveBeenCalledWith(
      ORG_ID,
      expect.objectContaining({ token: VALID_TOKEN })
    );
  });

  it("reads against the session's organization", async () => {
    await GET(...getRequest());

    expect(mocks.service.getOrgCredentialInfo).toHaveBeenCalledWith(ORG_ID);
  });
});

describe("credential validation at the route boundary", () => {
  it.each([
    ["a token missing the sk_ half", "tk_publiconly"],
    ["a token missing the tk_ half", "sk_secretonly"],
    ["an empty token", ""],
    ["a token with a trailing newline", `${VALID_TOKEN}\n`],
  ])("rejects %s before it reaches persistence", async (_label, token) => {
    const response = await PUT(...putRequest({ token }));

    expect(response.status).toBe(400);
    expect(mocks.service.setOrgCredential).not.toHaveBeenCalled();
  });

  it("accepts an https base-URL override", async () => {
    const response = await PUT(
      ...putRequest({
        token: VALID_TOKEN,
        baseUrl: "https://pensero.example.com/api",
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.service.setOrgCredential).toHaveBeenCalledWith(
      ORG_ID,
      expect.objectContaining({ baseUrl: "https://pensero.example.com/api" })
    );
  });

  it.each([
    ["plaintext http to a public host", "http://pensero.example.com/api"],
    ["loopback by name", "http://localhost:8000/api"],
    ["loopback by v4 address", "http://127.0.0.1:8000/api"],
    ["loopback by v6 address", "http://[::1]:8000/api"],
    ["a relative path", "/api"],
  ])("rejects a base URL that is %s", async (_label, baseUrl) => {
    const response = await PUT(...putRequest({ token: VALID_TOKEN, baseUrl }));

    expect(response.status).toBe(400);
    expect(mocks.service.setOrgCredential).not.toHaveBeenCalled();
  });

  it("stores a whitespace-padded base URL trimmed", async () => {
    const response = await PUT(
      ...putRequest({
        token: VALID_TOKEN,
        baseUrl: "  https://pensero.example.com/api  ",
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.service.setOrgCredential).toHaveBeenCalledWith(
      ORG_ID,
      expect.objectContaining({ baseUrl: "https://pensero.example.com/api" })
    );
  });

  it.each([
    ["a query string", "https://pensero.example.com/api?x=1"],
    ["a fragment", "https://pensero.example.com/api#frag"],
  ])("rejects a base URL carrying %s", async (_label, baseUrl) => {
    const response = await PUT(...putRequest({ token: VALID_TOKEN, baseUrl }));

    expect(response.status).toBe(400);
    expect(mocks.service.setOrgCredential).not.toHaveBeenCalled();
  });

  it.each([
    [
      "username and password",
      "https://tk_public:sk_secret@pensero.example.com/api",
    ],
    ["a username alone", "https://tk_public@pensero.example.com/api"],
  ])("rejects a base URL carrying %s", async (_label, baseUrl) => {
    const response = await PUT(...putRequest({ token: VALID_TOKEN, baseUrl }));

    expect(response.status).toBe(400);
    expect(mocks.service.setOrgCredential).not.toHaveBeenCalled();
  });

  it.each([
    ["loopback by name over https", "https://localhost:8000/api"],
    ["loopback by address over https", "https://127.0.0.1:8000/api"],
    ["an RFC 1918 address over https", "https://10.0.1.5/api"],
    ["the cloud metadata endpoint", "https://169.254.169.254/api"],
    ["an IPv4-mapped private v6 address", "https://[::ffff:10.0.1.5]/api"],
  ])("rejects an internal target reached over %s", async (_label, baseUrl) => {
    const response = await PUT(...putRequest({ token: VALID_TOKEN, baseUrl }));

    expect(response.status).toBe(400);
    expect(mocks.service.setOrgCredential).not.toHaveBeenCalled();
  });

  it("treats an omitted base URL as inheriting the deployment default", async () => {
    const response = await PUT(...putRequest({ token: VALID_TOKEN }));

    expect(response.status).toBe(200);
    const [, credential] = mocks.service.setOrgCredential.mock.calls[0] as [
      string,
      { baseUrl?: string | null },
    ];
    expect(credential.baseUrl ?? null).toBeNull();
  });
});

describe("a base URL that duplicates the delivery path is refused offline", () => {
  it("rejects the exact value the incident org stored, without persisting", async () => {
    const response = await PUT(
      ...putRequest({ token: VALID_TOKEN, baseUrl: DOUBLED_BASE })
    );

    expect(response.status).toBe(400);
    expect(mocks.service.setOrgCredential).not.toHaveBeenCalled();
  });

  it("tells the admin what to type instead", async () => {
    const response = await PUT(
      ...putRequest({ token: VALID_TOKEN, baseUrl: DOUBLED_BASE })
    );
    const body = await response.json();

    expect(JSON.stringify(body)).toContain(PENSERO_DELIVERY_PATH);
    expect(JSON.stringify(body)).toContain(DEFAULT_PENSERO_BASE_URL);
  });

  it("rejects the same paste spelled with a trailing slash", async () => {
    const response = await PUT(
      ...putRequest({ token: VALID_TOKEN, baseUrl: `${DOUBLED_BASE}/` })
    );

    expect(response.status).toBe(400);
    expect(mocks.service.setOrgCredential).not.toHaveBeenCalled();
  });

  it("accepts a case-varying path, because it does NOT double", async () => {
    const baseUrl = `${DEFAULT_PENSERO_BASE_URL}/V1/Delivery`;

    const response = await PUT(...putRequest({ token: VALID_TOKEN, baseUrl }));

    expect(response.status).toBe(200);
    expect(mocks.service.setOrgCredential).toHaveBeenCalledWith(
      ORG_ID,
      expect.objectContaining({ baseUrl })
    );
  });

  it("still accepts a legitimate multi-segment tenant base", async () => {
    const response = await PUT(
      ...putRequest({ token: VALID_TOKEN, baseUrl: TENANT_BASE })
    );

    expect(response.status).toBe(200);
    expect(mocks.service.setOrgCredential).toHaveBeenCalledWith(
      ORG_ID,
      expect.objectContaining({ baseUrl: TENANT_BASE })
    );
  });

  it.each([
    ["a lookalike segment elsewhere", "https://pensero.ai/v1/delivery-hub/api"],
    ["a pluralized tail", "https://pensero.ai/api/v1/deliveries"],
  ])("still accepts a base with %s", async (_label, baseUrl) => {
    const response = await PUT(...putRequest({ token: VALID_TOKEN, baseUrl }));

    expect(response.status).toBe(200);
    expect(mocks.service.setOrgCredential).toHaveBeenCalledTimes(1);
  });
});

describe("the token never crosses back to the client", () => {
  it("does not echo the submitted token in the write response", async () => {
    const response = await PUT(...putRequest({ token: VALID_TOKEN }));
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(text.includes(VALID_TOKEN)).toBe(false);
    expect(text.includes(TOKEN_LAST_FOUR)).toBe(true);
  });

  it("returns only presence and a fingerprint on read", async () => {
    const response = await GET(...getRequest());
    const payload = (await response.json()) as {
      data: Record<string, unknown>;
    };

    expect(payload.data.isSet).toBe(true);
    expect(payload.data.lastFour).toBe(TOKEN_LAST_FOUR);
    expect("token" in payload.data).toBe(false);
    expect("apiTokenEncrypted" in payload.data).toBe(false);
  });
});

import { generateKeyPairSync, sign } from "node:crypto";
import {
  ApiKeyScope,
  DESKTOP_POP_GATEWAY_ID_HEADER,
  DESKTOP_POP_SIGNATURE_HEADER,
  DESKTOP_POP_TIMESTAMP_HEADER,
} from "@repo/api/src/types/api-key";
import { Result } from "@repo/api/src/types/result";
import { issueDesktopAccessToken } from "@repo/auth/desktop-session-jwt";
import { ApiKeySource } from "@repo/database";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockRequest,
  createMockRouteContext,
} from "@/__tests__/utils/auth-helpers";
import { apiKeysService } from "@/app/api-keys/service";
import { computeTargetsService } from "@/app/compute-targets/service";
import { organizationsService } from "@/app/organizations/service";
import { usersService } from "@/app/users/service";
import {
  getDesktopManagedPopFailure,
  getDesktopManagedPopRequestFailure,
  verifyDesktopManagedPop,
} from "@/lib/auth/desktop-managed-pop";
import { POST } from "./route";

vi.mock("@repo/observability/log", () => ({
  log: {
    error: vi.fn(),
    flush: vi.fn(async () => undefined),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));
vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));
vi.mock("@/app/api-keys/service", () => ({
  apiKeysService: {
    touchLastUsedAt: vi.fn(),
    verifyKeyWithMetadata: vi.fn(),
  },
}));
vi.mock("@/app/organizations/service", () => ({
  organizationsService: { findById: vi.fn() },
}));
vi.mock("@/app/users/service", () => ({
  usersService: { findById: vi.fn() },
}));
vi.mock("@/app/compute-targets/service", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/app/compute-targets/service")>();
  return { ...original, computeTargetsService: { register: vi.fn() } };
});
vi.mock("@/lib/auth/desktop-managed-pop", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@/lib/auth/desktop-managed-pop")>();
  return {
    ...original,
    getDesktopManagedPopRequestFailure: vi.fn(
      original.getDesktopManagedPopRequestFailure
    ),
  };
});

const SECRET_ENV = "DESKTOP_SESSION_JWT_SECRET";
const TEST_SECRET = "register-route-test-secret-0123456789abcdef";
const REGISTER_URL = "https://api.closedloop.ai/compute-targets/register";
const USER_ID = "user-1";
const ORG_ID = "org-1";
const GATEWAY_ID = "550e8400-e29b-41d4-a716-446655440000";
const API_KEY = "sk_live_managed";
const BODY = {
  machineName: "machine-1",
  platform: "darwin",
  capabilities: { desktopClientVersion: "1.2.3" },
  supportedOperations: [],
  gatewayId: GATEWAY_ID,
};
const TARGET = {
  id: "target-1",
  organizationId: ORG_ID,
  userId: USER_ID,
  machineName: BODY.machineName,
  platform: BODY.platform,
  capabilities: BODY.capabilities,
  supportedOperations: [],
  lastSeenAt: new Date(),
  isOnline: true,
  isSharedWithOrg: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const originalSecret = process.env[SECRET_ENV];

beforeEach(() => {
  vi.clearAllMocks();
  process.env[SECRET_ENV] = TEST_SECRET;
  vi.mocked(usersService.findById).mockResolvedValue({
    id: USER_ID,
    clerkId: "clerk-user-1",
    organizationId: ORG_ID,
    active: true,
  } as never);
  vi.mocked(organizationsService.findById).mockResolvedValue({
    id: ORG_ID,
    clerkId: "org_clerk_1",
  } as never);
  vi.mocked(computeTargetsService.register).mockResolvedValue(
    Result.ok(TARGET)
  );
});

afterEach(() => {
  if (originalSecret === undefined) {
    Reflect.deleteProperty(process.env, SECRET_ENV);
  } else {
    process.env[SECRET_ENV] = originalSecret;
  }
});

function register(
  headers: Record<string, string>,
  body: Record<string, unknown> = BODY
) {
  return POST(
    createMockRequest({
      url: REGISTER_URL,
      method: "POST",
      body,
      headers,
    }),
    createMockRouteContext({})
  );
}

function managedKey(): {
  popHeaders: Record<string, string>;
} {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const timestamp = String(Math.floor(Date.now() / 1000));
  const canonical = [
    "POST",
    "/compute-targets/register",
    timestamp,
    GATEWAY_ID,
  ].join("\n");
  vi.mocked(apiKeysService.verifyKeyWithMetadata).mockResolvedValue({
    apiKeyId: "api-key-1",
    userId: USER_ID,
    organizationId: ORG_ID,
    scopes: [ApiKeyScope.Read, ApiKeyScope.Write],
    source: ApiKeySource.DESKTOP_MANAGED,
    gatewayId: GATEWAY_ID,
    boundPublicKey: publicKey
      .export({ format: "pem", type: "spki" })
      .toString(),
    clerkUserId: "clerk-user-1",
    organizationClerkId: "org_clerk_1",
  });
  return {
    popHeaders: {
      [DESKTOP_POP_GATEWAY_ID_HEADER]: GATEWAY_ID,
      [DESKTOP_POP_TIMESTAMP_HEADER]: timestamp,
      [DESKTOP_POP_SIGNATURE_HEADER]: sign(
        null,
        Buffer.from(canonical, "utf8"),
        privateKey
      ).toString("base64url"),
    },
  };
}

function enforcePopOnce(): void {
  vi.mocked(getDesktopManagedPopRequestFailure).mockImplementationOnce(
    async ({ keyContext, request }) =>
      getDesktopManagedPopFailure(
        verifyDesktopManagedPop({ keyContext, request, mode: "enforce" })
      )
  );
}

function registeredFor(): unknown[][] {
  return vi
    .mocked(computeTargetsService.register)
    .mock.calls.map(([organizationId, userId, input]) => [
      organizationId,
      userId,
      input.gatewayId,
    ]);
}

describe("POST /compute-targets/register auth", () => {
  it("accepts a malformed optional digest and emits only its field and error code", async () => {
    const malformed = "private-fixture-value";
    const { token } = await issueDesktopAccessToken({
      userId: USER_ID,
      organizationId: ORG_ID,
      sessionId: "session-1",
    });
    const response = await register(
      { authorization: `Bearer ${token}` },
      { ...BODY, machineIdentityDigest: malformed }
    );
    expect(response.status).toBe(200);
    expect(
      vi.mocked(computeTargetsService.register).mock.calls[0]?.[2]
        .machineIdentityDigest
    ).toBeUndefined();
    const warnings = JSON.stringify(vi.mocked(log.warn).mock.calls);
    expect(warnings).toContain("telemetry.validation_failed");
    expect(warnings).toContain("machineIdentityDigest");
    expect(warnings).not.toContain(malformed);
  });
  it("registers for a desktop session Bearer", async () => {
    const { token } = await issueDesktopAccessToken({
      userId: USER_ID,
      organizationId: ORG_ID,
      sessionId: "session-1",
    });

    const response = await register({ authorization: `Bearer ${token}` });

    expect(response.status).toBe(200);
    expect((await response.json()).data.id).toBe(TARGET.id);
    expect(registeredFor()).toEqual([[ORG_ID, USER_ID, GATEWAY_ID]]);
  });

  it("registers for a desktop-managed API key with valid PoP headers under enforced PoP", async () => {
    const { popHeaders } = managedKey();
    enforcePopOnce();

    const response = await register({
      authorization: `Bearer ${API_KEY}`,
      ...popHeaders,
    });

    expect(response.status).toBe(200);
    expect(apiKeysService.verifyKeyWithMetadata).toHaveBeenCalledWith(
      API_KEY,
      expect.anything()
    );
    expect(registeredFor()).toEqual([[ORG_ID, USER_ID, GATEWAY_ID]]);
  });

  it("refuses a desktop-managed API key whose PoP signature is from another key pair under enforced PoP", async () => {
    const { popHeaders: otherKeyPairHeaders } = managedKey();
    managedKey();
    enforcePopOnce();

    const response = await register({
      authorization: `Bearer ${API_KEY}`,
      ...otherKeyPairHeaders,
    });

    expect(response.status).toBe(403);
    expect(computeTargetsService.register).not.toHaveBeenCalled();
  });

  it("registers a desktop-managed API key that sends no PoP headers, as managed PoP runs in monitor mode today", async () => {
    managedKey();

    const response = await register({ authorization: `Bearer ${API_KEY}` });

    expect(response.status).toBe(200);
    expect(registeredFor()).toEqual([[ORG_ID, USER_ID, GATEWAY_ID]]);
  });

  it("answers 409 when the gatewayId is bound to another target", async () => {
    const { popHeaders } = managedKey();
    vi.mocked(computeTargetsService.register).mockResolvedValue(
      Result.err("gateway_conflict")
    );

    const response = await register({
      authorization: `Bearer ${API_KEY}`,
      ...popHeaders,
    });

    expect(response.status).toBe(409);
    expect((await response.json()).success).toBe(false);
  });
});

describe("POST /compute-targets/register gatewayId (ISS-12032)", () => {
  async function sessionBearer(): Promise<Record<string, string>> {
    const { token } = await issueDesktopAccessToken({
      userId: USER_ID,
      organizationId: ORG_ID,
      sessionId: "session-1",
    });
    return { authorization: `Bearer ${token}` };
  }

  it("passes an explicit null to the service, which clears the stored gatewayId", async () => {
    const response = await register(await sessionBearer(), {
      ...BODY,
      gatewayId: null,
    });

    expect(response.status).toBe(200);
    const [, , input] =
      vi.mocked(computeTargetsService.register).mock.calls[0] ?? [];
    expect(input).toHaveProperty("gatewayId", null);
  });

  it("passes an omitted gatewayId through omitted, which leaves the stored one alone", async () => {
    const { gatewayId: _omitted, ...body } = BODY;

    const response = await register(await sessionBearer(), body);

    expect(response.status).toBe(200);
    const [, , input] =
      vi.mocked(computeTargetsService.register).mock.calls[0] ?? [];
    expect(input).toBeDefined();
    expect(Object.hasOwn(input ?? {}, "gatewayId")).toBe(false);
  });
});

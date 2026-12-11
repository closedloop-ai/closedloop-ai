import { generateKeyPairSync } from "node:crypto";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  desktopDeviceOnboardingService: {
    start: vi.fn(),
    poll: vi.fn(),
    approve: vi.fn(),
    deny: vi.fn(),
    getByUserCode: vi.fn(),
  },
  resolveSessionUser: vi.fn(),
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    flush: vi.fn(() => Promise.resolve()),
  },
  scheduleLogFlush: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({ log: mocks.log }));
vi.mock("@/lib/route-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/route-utils")>()),
  scheduleLogFlush: mocks.scheduleLogFlush,
}));

vi.mock("./service", () => ({
  desktopDeviceOnboardingService: mocks.desktopDeviceOnboardingService,
}));

vi.mock("@/lib/auth/session-user", () => ({
  resolveSessionUser: mocks.resolveSessionUser,
}));

import {
  countedEndlessBody,
  maxPullForHandshakeCap,
  streamRequest,
} from "@/__tests__/utils/bounded-body.test-helpers";
import {
  oneDesktopConnectRejection,
  readDesktopConnectRejection,
} from "@/__tests__/utils/desktop-connect-rejected.test-helpers";
import {
  stubTrustedOriginEnv,
  TRUSTED_APP_ORIGIN,
  UNTRUSTED_ORIGIN,
} from "@/__tests__/utils/trusted-origin.test-helpers";
import { desktopConnectRejectionThrottle } from "@/app/desktop/contract";
import { DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES } from "@/app/desktop/route-helpers";
import { REQUEST_BODY_OVER_CAP_EVENT } from "@/lib/route-utils";
import { POST as approvePOST } from "./approve/route";
import { POST as pollPOST } from "./poll/route";
import { GET as sessionGET } from "./session/route";
import { POST as startPOST } from "./start/route";

const gatewayId = "019dd545-b11d-444d-9956-0310752e2481";
const deviceSessionId = "019dd545-9926-7447-99fe-2671bf53acb1";

function publicKeyPem(): string {
  const { publicKey } = generateKeyPairSync("ed25519");
  return publicKey.export({ format: "pem", type: "spki" }).toString();
}

function jsonRequest(body: unknown, headers?: HeadersInit): Request {
  return new Request("https://api.closedloop.ai/desktop/device-onboarding", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function startBody(overrides: Record<string, unknown> = {}) {
  return {
    webAppOrigin: TRUSTED_APP_ORIGIN,
    gatewayId,
    gatewayPublicKeyPem: publicKeyPem(),
    machineName: "Daveth-MBP",
    platform: "darwin",
    desktopVersion: "0.13.22",
    desktopSecurityUpgradeProtocolVersion: 1,
    ...overrides,
  };
}

const DEVICE_ONBOARDING_URL =
  "https://api.closedloop.ai/desktop/device-onboarding";
const SESSION_LOOKUP_URL = `${DEVICE_ONBOARDING_URL}/session`;

describe("DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES", () => {
  it("pins the desktop handshake cap at 64 KiB", () => {
    expect(DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES).toBe(65_536);
  });
});

describe("Desktop device-onboarding route contracts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubTrustedOriginEnv();
    desktopConnectRejectionThrottle.clear();
    mocks.resolveSessionUser.mockResolvedValue({
      clerkUserId: "clerk-user-1",
      user: {
        id: "user-1",
        organizationId: "org-1",
      },
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("stops pulling an oversized start body instead of buffering it", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => {});
    const stream = countedEndlessBody();

    const response = await startPOST(
      streamRequest(DEVICE_ONBOARDING_URL, stream.body)
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      code: "INVALID_DEVICE_SESSION_REQUEST",
      retryable: false,
    });
    expect(stream.cancelled()).toBe(true);
    expect(stream.bytesPulled()).toBeLessThanOrEqual(maxPullForHandshakeCap());
    expect(mocks.desktopDeviceOnboardingService.start).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      REQUEST_BODY_OVER_CAP_EVENT,
      expect.objectContaining({ maxBytes: DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES })
    );
  });

  it("rejects a non-allowlisted webAppOrigin without starting a device session", async () => {
    const response = await startPOST(
      jsonRequest(startBody({ webAppOrigin: UNTRUSTED_ORIGIN }))
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      code: "INVALID_DEVICE_SESSION_REQUEST",
      retryable: false,
    });
    expect(mocks.desktopDeviceOnboardingService.start).not.toHaveBeenCalled();
  });

  it("starts a device session for an allowlisted webAppOrigin", async () => {
    mocks.desktopDeviceOnboardingService.start.mockResolvedValue({
      status: "rate_limited",
    });

    const response = await startPOST(jsonRequest(startBody()));

    expect(response.status).toBe(429);
    expect(mocks.desktopDeviceOnboardingService.start).toHaveBeenCalledWith(
      expect.objectContaining({ webAppOrigin: TRUSTED_APP_ORIGIN })
    );
  });

  it("accepts a start payload carrying desktopSecurityUpgradeProtocolVersion", async () => {
    mocks.desktopDeviceOnboardingService.start.mockResolvedValue({
      status: "started",
      deviceSessionId,
      deviceSessionSecret: "secret",
      userCode: "ABCD1234",
      verificationUrl: `${TRUSTED_APP_ORIGIN}/desktop/connect`,
      expiresAt: new Date("2026-10-22T12:00:00.000Z"),
      pollIntervalSeconds: 5,
    });

    const response = await startPOST(
      jsonRequest(startBody({ desktopSecurityUpgradeProtocolVersion: 1 }))
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      deviceSessionId,
      userCode: "ABCD1234",
    });
    expect(mocks.desktopDeviceOnboardingService.start).toHaveBeenCalledWith(
      expect.objectContaining({ desktopSecurityUpgradeProtocolVersion: 1 })
    );
  });

  it.each([
    ["omits", undefined],
    ["sends an unknown", 2],
  ])(
    "rejects a start payload that %s desktopSecurityUpgradeProtocolVersion",
    async (_label, desktopSecurityUpgradeProtocolVersion) => {
      const response = await startPOST(
        jsonRequest(startBody({ desktopSecurityUpgradeProtocolVersion }))
      );

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        code: "INVALID_DEVICE_SESSION_REQUEST",
        retryable: false,
      });
      expect(mocks.desktopDeviceOnboardingService.start).not.toHaveBeenCalled();
    }
  );

  it("returns an exact retryable rate-limit contract on start", async () => {
    mocks.desktopDeviceOnboardingService.start.mockResolvedValue({
      status: "rate_limited",
    });

    const response = await startPOST(
      jsonRequest(
        {
          webAppOrigin: "http://localhost:3000",
          gatewayId,
          gatewayPublicKeyPem: publicKeyPem(),
          machineName: "Daveth-MBP",
          platform: "darwin",
          desktopVersion: "0.13.22",
          desktopSecurityUpgradeProtocolVersion: 1,
        },
        { "x-forwarded-for": "203.0.113.10, 10.0.0.1" }
      )
    );

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({
      code: "DEVICE_SESSION_RATE_LIMITED",
      retryable: true,
    });
    expect(mocks.desktopDeviceOnboardingService.start).toHaveBeenCalledWith(
      expect.objectContaining({ requestIp: "203.0.113.10" })
    );
  });

  it("returns an exact retryable poll failure when persistence throws", async () => {
    mocks.desktopDeviceOnboardingService.poll.mockRejectedValue(
      new Error("database unavailable")
    );

    const response = await pollPOST(
      jsonRequest({
        deviceSessionId,
        deviceSessionSecret: "secret",
      })
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      code: "DEVICE_SESSION_POLL_FAILED",
      retryable: true,
    });
  });

  it("returns an exact retryable approval failure when persistence throws", async () => {
    mocks.desktopDeviceOnboardingService.approve.mockRejectedValue(
      new Error("database unavailable")
    );

    const response = await approvePOST(
      jsonRequest({
        userCode: "ABCD1234",
        action: "approve",
      })
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      code: "DEVICE_SESSION_APPROVAL_FAILED",
      retryable: true,
    });
  });

  it("returns an exact retryable deny failure when persistence throws", async () => {
    mocks.desktopDeviceOnboardingService.deny.mockRejectedValue(
      new Error("database unavailable")
    );

    const response = await approvePOST(
      jsonRequest({
        userCode: "ABCD1234",
        action: "deny",
      })
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      code: "DEVICE_SESSION_APPROVAL_FAILED",
      retryable: true,
    });
    expect(mocks.desktopDeviceOnboardingService.deny).toHaveBeenCalledWith({
      userCode: "ABCD1234",
      organizationId: "org-1",
      userId: "user-1",
    });
  });

  it("returns only non-secret presentation fields from the session lookup", async () => {
    const createdAt = new Date("2026-06-26T18:40:00.000Z");
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    mocks.desktopDeviceOnboardingService.getByUserCode = vi
      .fn()
      .mockResolvedValue({
        id: deviceSessionId,
        userCode: "ABCD1234",
        machineName: "Daveth-MBP",
        platform: "darwin",
        webAppOrigin: "https://app.closedloop.ai",
        status: "pending",
        createdAt,
        expiresAt,
        deviceSessionSecretHash: "hash-should-never-be-returned",
        gatewayPublicKeyPem: "-----BEGIN PUBLIC KEY-----",
        onboardingAttemptId: "attempt-should-never-be-returned",
        requestIpHash: "ip-should-never-be-returned",
      });

    const response = await sessionGET(
      new Request(
        "https://api.closedloop.ai/desktop/device-onboarding/session?code=ABCD1234"
      )
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      userCode: "ABCD1234",
      machineName: "Daveth-MBP",
      platform: "darwin",
      webAppOrigin: "https://app.closedloop.ai",
      status: "pending",
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    const serialized = JSON.stringify(body);
    for (const secret of [
      "hash-should-never-be-returned",
      "-----BEGIN PUBLIC KEY-----",
      "gatewayPublicKeyPem",
      "attempt-should-never-be-returned",
      "ip-should-never-be-returned",
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("returns an exact retryable session lookup failure when persistence throws", async () => {
    mocks.desktopDeviceOnboardingService.getByUserCode = vi
      .fn()
      .mockRejectedValue(new Error("database unavailable"));

    const response = await sessionGET(
      new Request(
        "https://api.closedloop.ai/desktop/device-onboarding/session?code=ABCD1234"
      )
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      code: "DEVICE_SESSION_LOOKUP_FAILED",
      retryable: true,
    });
  });

  it("approves the device session for the signed-in user's org", async () => {
    mocks.desktopDeviceOnboardingService.approve.mockResolvedValue({
      status: "approved",
      machineName: "Daveth-MBP",
      platform: "darwin",
      webAppOrigin: TRUSTED_APP_ORIGIN,
    });

    const response = await approvePOST(
      jsonRequest({ userCode: "abcd1234", action: "approve" })
    );

    expect(response.status).toBe(200);
    expect(mocks.desktopDeviceOnboardingService.approve).toHaveBeenCalledWith({
      userCode: "ABCD1234",
      organizationId: "org-1",
      userId: "user-1",
    });
  });

  it("denies a device", async () => {
    mocks.desktopDeviceOnboardingService.deny.mockResolvedValue({
      status: "denied",
      machineName: "Daveth-MBP",
      platform: "darwin",
      webAppOrigin: TRUSTED_APP_ORIGIN,
    });

    const response = await approvePOST(
      jsonRequest({ userCode: "ABCD1234", action: "deny" })
    );

    expect(response.status).toBe(200);
    expect(mocks.desktopDeviceOnboardingService.deny).toHaveBeenCalledWith({
      userCode: "ABCD1234",
      organizationId: "org-1",
      userId: "user-1",
    });
  });

  const unauthenticatedSessions = [
    {
      name: "signed out",
      arrange: () => mocks.resolveSessionUser.mockResolvedValue(null),
    },
    {
      name: "the auth provider is down",
      arrange: () =>
        mocks.resolveSessionUser.mockRejectedValue(new Error("clerk down")),
    },
  ];

  it.each(unauthenticatedSessions)(
    "refuses approve without touching the device session when $name",
    async ({ arrange }) => {
      arrange();

      const response = await approvePOST(
        jsonRequest({ userCode: "ABCD1234", action: "approve" })
      );

      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({
        code: "SESSION_REQUIRED",
        retryable: false,
      });
      expect(
        mocks.desktopDeviceOnboardingService.approve
      ).not.toHaveBeenCalled();
      expect(mocks.desktopDeviceOnboardingService.deny).not.toHaveBeenCalled();
    }
  );

  it.each(unauthenticatedSessions)(
    "refuses the session lookup without reading the device session when $name",
    async ({ arrange }) => {
      arrange();
      mocks.desktopDeviceOnboardingService.getByUserCode = vi.fn();

      const response = await sessionGET(
        new Request(`${SESSION_LOOKUP_URL}?code=ABCD1234`)
      );

      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({
        code: "SESSION_REQUIRED",
        retryable: false,
      });
      expect(
        mocks.desktopDeviceOnboardingService.getByUserCode
      ).not.toHaveBeenCalled();
    }
  );

  it.each(["approve", "deny"] as const)(
    "maps a null %s result to the not-found contract",
    async (action) => {
      mocks.desktopDeviceOnboardingService[action].mockResolvedValue(null);

      const response = await approvePOST(
        jsonRequest({ userCode: "ABCD1234", action })
      );

      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toEqual({
        code: "DEVICE_SESSION_NOT_FOUND",
        retryable: false,
      });
    }
  );

  it("maps a null poll result to a non-retryable invalid", async () => {
    mocks.desktopDeviceOnboardingService.poll.mockResolvedValue(null);

    const response = await pollPOST(
      jsonRequest({ deviceSessionId, deviceSessionSecret: "wrong" })
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      code: "DEVICE_SESSION_INVALID",
      retryable: false,
    });
  });

  const invalidApprovalBodies = [
    {
      name: "the user code is shorter than the minimum",
      body: { userCode: "AB", action: "approve" },
    },
    {
      name: "the action is outside the enum",
      body: { userCode: "ABCD1234", action: "revoke" },
    },
  ];

  it.each(invalidApprovalBodies)(
    "rejects the approval body when $name",
    async ({ body }) => {
      const response = await approvePOST(jsonRequest(body));

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        code: "INVALID_DEVICE_SESSION_APPROVAL",
        retryable: false,
      });
      expect(
        mocks.desktopDeviceOnboardingService.approve
      ).not.toHaveBeenCalled();
      expect(mocks.desktopDeviceOnboardingService.deny).not.toHaveBeenCalled();
    }
  );

  it("stops pulling an oversized approval body instead of buffering it", async () => {
    const stream = countedEndlessBody();

    const response = await approvePOST(
      streamRequest(DEVICE_ONBOARDING_URL, stream.body)
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      code: "INVALID_DEVICE_SESSION_APPROVAL",
      retryable: false,
    });
    expect(stream.cancelled()).toBe(true);
    expect(stream.bytesPulled()).toBeLessThanOrEqual(maxPullForHandshakeCap(2));
    expect(mocks.desktopDeviceOnboardingService.approve).not.toHaveBeenCalled();
    expect(mocks.log.warn).toHaveBeenCalledWith(
      REQUEST_BODY_OVER_CAP_EVENT,
      expect.objectContaining({ maxBytes: DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES })
    );
  });

  it("rejects a malformed poll body with the exact invalid-poll contract", async () => {
    const response = await pollPOST(
      jsonRequest({ deviceSessionId: "not-a-uuid", deviceSessionSecret: "s" })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      code: "INVALID_DEVICE_SESSION_POLL",
      retryable: false,
    });
    expect(mocks.desktopDeviceOnboardingService.poll).not.toHaveBeenCalled();
  });

  const invalidLookupCodes = [
    { name: "the code parameter is absent", query: "" },
    { name: "the code parameter is only whitespace", query: "?code=%20%20" },
  ];

  it.each(invalidLookupCodes)(
    "rejects the session lookup without querying when $name",
    async ({ query }) => {
      mocks.desktopDeviceOnboardingService.getByUserCode = vi.fn();

      const response = await sessionGET(
        new Request(`${SESSION_LOOKUP_URL}${query}`)
      );

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        code: "INVALID_DEVICE_SESSION_CODE",
        retryable: false,
      });
      expect(
        mocks.desktopDeviceOnboardingService.getByUserCode
      ).not.toHaveBeenCalled();
    }
  );

  const missingLookupRows = [
    { name: "no device session matches the code", row: null },
    {
      name: "the matching device session has expired",
      row: {
        userCode: "ABCD1234",
        machineName: "Daveth-MBP",
        platform: "darwin",
        webAppOrigin: TRUSTED_APP_ORIGIN,
        status: "pending",
        createdAt: new Date("2026-06-26T18:40:00.000Z"),
        expiresAt: new Date(Date.now() - 60_000),
      },
    },
  ];

  it.each(missingLookupRows)(
    "returns the not-found contract when $name",
    async ({ row }) => {
      mocks.desktopDeviceOnboardingService.getByUserCode = vi
        .fn()
        .mockResolvedValue(row);

      const response = await sessionGET(
        new Request(`${SESSION_LOOKUP_URL}?code=ABCD1234`)
      );

      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toEqual({
        code: "DEVICE_SESSION_NOT_FOUND",
        retryable: false,
      });
    }
  );

  it("returns the exact retryable persist-failure contract on start", async () => {
    mocks.desktopDeviceOnboardingService.start.mockRejectedValue(
      new Error("database unavailable")
    );

    const response = await startPOST(jsonRequest(startBody()));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      code: "DEVICE_SESSION_PERSIST_FAILED",
      retryable: true,
    });
  });
});

describe("POST /desktop/device-onboarding/poll body cap", () => {
  it("stops pulling an oversized body instead of buffering it", async () => {
    const stream = countedEndlessBody();

    const response = await pollPOST(
      streamRequest(DEVICE_ONBOARDING_URL, stream.body)
    );

    expect(response.status).toBe(400);
    expect(stream.cancelled()).toBe(true);
    expect(stream.bytesPulled()).toBeLessThanOrEqual(maxPullForHandshakeCap());
  });
});

const startRejectionBranches = [
  {
    name: "the body fails schema validation",
    arrange: () => {},
    request: () => jsonRequest({}),
    status: 400,
    fields: {
      reason: "INVALID_DEVICE_SESSION_REQUEST",
      stage: "device_onboarding_start",
    },
  },
  {
    name: "the webAppOrigin is not allowlisted",
    arrange: () => {},
    request: () => jsonRequest(startBody({ webAppOrigin: UNTRUSTED_ORIGIN })),
    status: 400,
    fields: {
      reason: "INVALID_DEVICE_SESSION_REQUEST",
      stage: "device_onboarding_start",
    },
  },
  {
    name: "the start is rate limited",
    arrange: () => {
      mocks.desktopDeviceOnboardingService.start.mockResolvedValue({
        status: "rate_limited",
      });
    },
    request: () => jsonRequest(startBody()),
    status: 429,
    fields: {
      reason: "DEVICE_SESSION_RATE_LIMITED",
      stage: "device_onboarding_start",
    },
  },
  {
    name: "device session persistence throws",
    arrange: () => {
      mocks.desktopDeviceOnboardingService.start.mockRejectedValue(
        new Error("database unavailable")
      );
    },
    request: () => jsonRequest(startBody()),
    status: 503,
    fields: {
      reason: "DEVICE_SESSION_PERSIST_FAILED",
      stage: "device_onboarding_start",
    },
  },
];

describe("POST /desktop/device-onboarding/start rejection telemetry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubTrustedOriginEnv();
    desktopConnectRejectionThrottle.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(startRejectionBranches)(
    "reports $fields.reason when $name",
    async ({ arrange, request, status, fields }) => {
      arrange();

      const response = await startPOST(request());

      expect(response.status).toBe(status);
      expect(readDesktopConnectRejection(mocks.log.warn)).toEqual(
        oneDesktopConnectRejection(fields)
      );
    }
  );

  it("reports nothing when the device session starts", async () => {
    mocks.desktopDeviceOnboardingService.start.mockResolvedValue({
      status: "started",
      deviceSessionId,
      deviceSessionSecret: "secret",
      userCode: "ABCD1234",
      verificationUrl: `${TRUSTED_APP_ORIGIN}/desktop/connect`,
      expiresAt: new Date("2026-06-29T12:15:00.000Z"),
      pollIntervalSeconds: 2,
    });

    const response = await startPOST(jsonRequest(startBody()));

    expect(response.status).toBe(200);
    expect(mocks.log.warn).not.toHaveBeenCalled();
  });
});

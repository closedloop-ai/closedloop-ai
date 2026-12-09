import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { DesktopDeviceSessionStatus } from "@repo/api/src/types/onboarding";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/database")>("@repo/database");
  return {
    ...actual,
    withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  };
});

vi.mock("@/app/compute-targets/service", () => ({
  computeTargetsService: { findOwnedDeviceById: vi.fn() },
}));

import {
  createModelDouble,
  type Row,
} from "@/__tests__/support/read-narrowing-projection.test-db";
import { computeTargetsService } from "@/app/compute-targets/service";
import { desktopAuthorizeService } from "@/app/desktop/authorize/service";
import { desktopDeviceOnboardingService } from "@/app/desktop/device-onboarding/service";
import { desktopOnboardingAttemptsService } from "@/app/desktop/onboarding-attempt/service";
import { desktopSessionService } from "@/app/desktop/session/service";
import { transcriptSyncService } from "@/app/desktop/transcripts/service";
import { TranscriptRateLimiter } from "@/app/desktop/transcripts/transcript-rate-limit";
import { hashToken } from "@/lib/auth/token-hash";
import {
  mockWithDbAll,
  mockWithDbCall,
  mockWithDbTx,
} from "../utils/db-helpers";

const COMPUTE_TARGET_ID = "22222222-2222-4222-8222-222222222222";
const DEVICE_SESSION_ID = "33333333-3333-4333-8333-333333333333";
const SESSION_DETAIL_ID = "55555555-5555-4555-8555-555555555555";
const SHA256 = "a".repeat(64);
const DEVICE_SESSION_SECRET = "device-session-secret";
const AUTHORIZATION_CODE = "authorization-code";
const NOW = new Date("2026-01-01T00:00:00.000Z");

const DEVICE_SESSION_EXCHANGE_COLUMNS = [
  "id",
  "status",
  "expiresAt",
  "userId",
  "organizationId",
  "onboardingAttemptId",
  "gatewayId",
  "gatewayPublicKeyPem",
  "machineName",
  "platform",
  "desktopVersion",
];

const DEVICE_SESSION_CLAIM_COLUMNS = [
  "id",
  "status",
  "expiresAt",
  "webAppOrigin",
  "gatewayId",
];

const DEVICE_SESSION_APPROVAL_COLUMNS = [
  "status",
  "machineName",
  "platform",
  "webAppOrigin",
];

const DEVICE_SESSION_LOOKUP_COLUMNS = [
  "userCode",
  "machineName",
  "platform",
  "webAppOrigin",
  "status",
  "createdAt",
  "expiresAt",
];

const DEVICE_SESSION_POLL_COLUMNS = [
  "id",
  "status",
  "expiresAt",
  "onboardingAttemptId",
  "webAppOrigin",
];

const AUTHORIZATION_CODE_REDEEM_COLUMNS = [
  "id",
  "userId",
  "organizationId",
  "gatewayId",
  "boundPublicKey",
  "codeChallenge",
  "redirectUri",
  "expiresAt",
  "redeemedAt",
];

const ATTEMPT_STATUS_COLUMNS = [
  "attemptId",
  "expiresAt",
  "consumedAt",
  "computeTargetId",
  "gatewayId",
];

const TRANSCRIPT_SYNC_ROW_COLUMNS = [
  "id",
  "uploadStatus",
  "permanentFailureReason",
  "rawSha256",
  "storedEtag",
  "syncedByteOffset",
  "sessionDetailId",
  "pendingUploadId",
  "pendingUploadStartedAt",
];

function deviceSessionRow(overrides: Row = {}): Row {
  return {
    id: DEVICE_SESSION_ID,
    deviceSessionSecretHash: hashToken(DEVICE_SESSION_SECRET),
    userCode: "ABCD1234",
    requestIpHash: "hash-of-the-request-ip",
    webAppOrigin: "https://app.example.com",
    gatewayId: "gateway-1",
    gatewayPublicKeyPem: "-----BEGIN PUBLIC KEY-----",
    machineName: "laptop",
    platform: "darwin",
    desktopVersion: "1.2.3",
    desktopSecurityUpgradeProtocolVersion: 1,
    status: DesktopDeviceSessionStatus.Pending,
    userId: null,
    organizationId: null,
    onboardingAttemptId: null,
    deniedAt: null,
    approvedAt: null,
    expiresAt: new Date("2026-01-01T01:00:00.000Z"),
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function authorizationCodeRow(overrides: Row = {}): Row {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    codeHash: hashToken(AUTHORIZATION_CODE),
    userId: "77777777-7777-4777-8777-777777777777",
    organizationId: "88888888-8888-4888-8888-888888888888",
    gatewayId: "gateway-1",
    boundPublicKey: "-----BEGIN PUBLIC KEY-----",
    codeChallenge: "challenge",
    redirectUri: "http://127.0.0.1:1234/callback",
    expiresAt: new Date("2026-01-01T00:00:30.000Z"),
    redeemedAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function onboardingAttemptRow(overrides: Row = {}): Row {
  return {
    attemptId: "attempt-1",
    userId: "77777777-7777-4777-8777-777777777777",
    organizationId: "88888888-8888-4888-8888-888888888888",
    webAppOrigin: "https://app.example.com",
    expiresAt: new Date("2026-01-01T01:00:00.000Z"),
    consumedAt: null,
    flowType: "desktop_first_connect",
    computeTargetId: COMPUTE_TARGET_ID,
    gatewayId: null,
    ...overrides,
  };
}

function transcriptRow(overrides: Row = {}): Row {
  return {
    id: "99999999-9999-4999-8999-999999999999",
    organizationId: "88888888-8888-4888-8888-888888888888",
    computeTargetId: COMPUTE_TARGET_ID,
    externalSessionId: "ext-session-1",
    sessionDetailId: SESSION_DETAIL_ID,
    sourceHarness: "claude",
    fileKey: "transcript.jsonl",
    objectStorageKey: "org/target/session/transcript.jsonl",
    uploadStatus: TranscriptUploadStatus.Uploaded,
    permanentFailureReason: null,
    rawSha256: SHA256,
    crc64nvme: "crc",
    rawByteSize: 128n,
    storedEtag: "etag-1",
    syncedByteOffset: 128n,
    sourceMtime: new Date("2026-01-01T00:00:00.000Z"),
    sourcePathHash: "path-hash",
    pendingUploadId: null,
    pendingUploadStartedAt: null,
    firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    lastObservedAt: new Date("2026-01-01T00:00:00.000Z"),
    uploadedAt: new Date("2026-01-01T00:00:00.000Z"),
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

const TRANSCRIPT_IDENTITY = {
  computeTargetId: COMPUTE_TARGET_ID,
  externalSessionId: "ext-session-1",
  fileKey: "transcript.jsonl",
};

const TRANSCRIPT_AUTH = {
  organizationId: "88888888-8888-4888-8888-888888888888",
  userId: "77777777-7777-4777-8777-777777777777",
  clerkUserId: "user_clerk_1",
};

function transcriptDeps() {
  return {
    now: () => Date.parse("2026-01-01T00:00:00.000Z"),
    rateLimiter: new TranscriptRateLimiter(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.mocked(computeTargetsService.findOwnedDeviceById).mockResolvedValue({
    id: COMPUTE_TARGET_ID,
  } as Awaited<ReturnType<typeof computeTargetsService.findOwnedDeviceById>>);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("desktop onboarding + session credential reads", () => {
  it("exchange reads only the columns it validates and binds, never the device-session secret hash", async () => {
    const desktopOnboardingDeviceSession = createModelDouble([
      deviceSessionRow({
        status: DesktopDeviceSessionStatus.Approved,
        expiresAt: new Date("2020-01-01T00:00:00.000Z"),
      }),
    ]);
    mockWithDbAll({ desktopOnboardingDeviceSession });

    const result = await desktopSessionService.exchange({
      deviceSessionId: DEVICE_SESSION_ID,
      deviceSessionSecret: DEVICE_SESSION_SECRET,
      request: new Request("https://api.example.com/desktop/session/exchange"),
      now: new Date("2026-01-01T00:00:00.000Z"),
    });

    expect(result.ok).toBe(false);
    expect(desktopOnboardingDeviceSession.returnedColumns).toEqual([
      DEVICE_SESSION_EXCHANGE_COLUMNS,
    ]);
  });

  it("approve claims on five columns and RETURNS only the four the approval page renders, never the secret hash", async () => {
    const desktopOnboardingDeviceSession = createModelDouble([
      deviceSessionRow(),
    ]);
    mockWithDbTx({ desktopOnboardingDeviceSession });
    mockWithDbCall({
      desktopOnboardingAttempt: {
        create: vi.fn().mockResolvedValue({ attemptId: "attempt-1" }),
      },
    });

    const approved = await desktopDeviceOnboardingService.approve({
      userCode: "ABCD1234",
      userId: "77777777-7777-4777-8777-777777777777",
      organizationId: "88888888-8888-4888-8888-888888888888",
    });

    expect(approved).toEqual({
      status: DesktopDeviceSessionStatus.Approved,
      machineName: "laptop",
      platform: "darwin",
      webAppOrigin: "https://app.example.com",
    });
    expect(desktopOnboardingDeviceSession.returnedColumns).toEqual([
      DEVICE_SESSION_CLAIM_COLUMNS,
      DEVICE_SESSION_APPROVAL_COLUMNS,
    ]);
  });

  it("deny claims the row and reads back only the seven lookup columns, never the secret hash", async () => {
    const desktopOnboardingDeviceSession = createModelDouble([
      deviceSessionRow(),
    ]);
    mockWithDbAll({ desktopOnboardingDeviceSession });

    const denied = await desktopDeviceOnboardingService.deny({
      userCode: "ABCD1234",
      userId: "77777777-7777-4777-8777-777777777777",
      organizationId: "88888888-8888-4888-8888-888888888888",
    });

    expect(denied).toEqual({
      userCode: "ABCD1234",
      machineName: "laptop",
      platform: "darwin",
      webAppOrigin: "https://app.example.com",
      status: DesktopDeviceSessionStatus.Denied,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      expiresAt: new Date("2026-01-01T01:00:00.000Z"),
    });
    expect(desktopOnboardingDeviceSession.returnedColumns).toEqual([
      DEVICE_SESSION_LOOKUP_COLUMNS,
    ]);
  });

  it("the session lookup reads only the columns the browser approval page renders", async () => {
    const desktopOnboardingDeviceSession = createModelDouble([
      deviceSessionRow(),
    ]);
    mockWithDbAll({ desktopOnboardingDeviceSession });

    const row = await desktopDeviceOnboardingService.getByUserCode("ABCD1234");

    expect(row).toEqual({
      userCode: "ABCD1234",
      machineName: "laptop",
      platform: "darwin",
      webAppOrigin: "https://app.example.com",
      status: DesktopDeviceSessionStatus.Pending,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      expiresAt: new Date("2026-01-01T01:00:00.000Z"),
    });
    expect(desktopOnboardingDeviceSession.returnedColumns).toEqual([
      DEVICE_SESSION_LOOKUP_COLUMNS,
    ]);
  });

  it("poll reads only the columns its status answer is folded from", async () => {
    const desktopOnboardingDeviceSession = createModelDouble([
      deviceSessionRow({
        status: DesktopDeviceSessionStatus.Approved,
        onboardingAttemptId: "attempt-1",
        expiresAt: new Date("2026-01-01T01:00:00.000Z"),
      }),
    ]);
    mockWithDbAll({ desktopOnboardingDeviceSession });

    const polled = await desktopDeviceOnboardingService.poll({
      deviceSessionId: DEVICE_SESSION_ID,
      deviceSessionSecret: DEVICE_SESSION_SECRET,
    });

    expect(polled).toEqual({
      status: DesktopDeviceSessionStatus.Approved,
      onboardingAttemptId: "attempt-1",
      webAppOrigin: "https://app.example.com",
      expiresAt: "2026-01-01T01:00:00.000Z",
    });
    expect(desktopOnboardingDeviceSession.returnedColumns).toEqual([
      DEVICE_SESSION_POLL_COLUMNS,
    ]);
  });

  it("redeem reads only the bindings it verifies, never the stored code hash", async () => {
    const desktopAuthorizationCode = createModelDouble([
      authorizationCodeRow({
        redeemedAt: new Date("2026-01-01T00:00:10.000Z"),
      }),
    ]);
    mockWithDbAll({ desktopAuthorizationCode });

    const result = await desktopAuthorizeService.redeem({
      code: AUTHORIZATION_CODE,
      codeVerifier: "verifier",
      gatewayId: "gateway-1",
      redirectUri: "http://127.0.0.1:1234/callback",
      request: new Request("https://api.example.com/desktop/authorize/token"),
      now: new Date("2026-01-01T00:00:20.000Z"),
    });

    expect(result.ok).toBe(false);
    expect(desktopAuthorizationCode.returnedColumns).toEqual([
      AUTHORIZATION_CODE_REDEEM_COLUMNS,
    ]);
  });

  it("getStatus reads only the five columns its provisioning answer is built from", async () => {
    const desktopOnboardingAttempt = createModelDouble([
      onboardingAttemptRow(),
    ]);
    mockWithDbAll({ desktopOnboardingAttempt });

    const status = await desktopOnboardingAttemptsService.getStatus(
      "attempt-1",
      "88888888-8888-4888-8888-888888888888",
      "77777777-7777-4777-8777-777777777777"
    );

    expect(status).toEqual({
      onboardingAttemptId: "attempt-1",
      expiresAt: "2026-01-01T01:00:00.000Z",
      computeTargetId: COMPUTE_TARGET_ID,
      status: "pending",
    });
    expect(desktopOnboardingAttempt.returnedColumns).toEqual([
      ATTEMPT_STATUS_COLUMNS,
    ]);
  });
});

describe("transcript sync reads", () => {
  it("the plan fast path reads only the sync columns", async () => {
    const sessionTranscript = createModelDouble([transcriptRow()]);
    mockWithDbCall({ sessionTranscript });

    const result = await transcriptSyncService.planSync({
      ...TRANSCRIPT_AUTH,
      request: {
        ...TRANSCRIPT_IDENTITY,
        sourceHarness: "claude",
        sourcePathHash: "path-hash",
        planEndOffset: 128,
        sha256: SHA256,
        crc64nvme: "crc",
        sourceMtime: undefined,
      },
      deps: transcriptDeps(),
    });

    expect(result).toEqual({
      ok: true,
      value: { mode: "noop", syncedByteOffset: 128, storedEtag: "etag-1" },
    });
    expect(sessionTranscript.returnedColumns).toEqual([
      TRANSCRIPT_SYNC_ROW_COLUMNS,
    ]);
  });

  it("the plan transaction read is narrowed too", async () => {
    mockWithDbCall({ sessionTranscript: createModelDouble([]) });
    const sessionTranscript = createModelDouble([transcriptRow()]);
    mockWithDbTx({ sessionTranscript });

    const result = await transcriptSyncService.planSync({
      ...TRANSCRIPT_AUTH,
      request: {
        ...TRANSCRIPT_IDENTITY,
        sourceHarness: "claude",
        sourcePathHash: "path-hash",
        planEndOffset: 128,
        sha256: SHA256,
        crc64nvme: "crc",
        sourceMtime: undefined,
      },
      deps: transcriptDeps(),
    });

    expect(result).toEqual({
      ok: true,
      value: { mode: "noop", syncedByteOffset: 128, storedEtag: "etag-1" },
    });
    expect(sessionTranscript.returnedColumns).toEqual([
      TRANSCRIPT_SYNC_ROW_COLUMNS,
    ]);
  });

  it("the idempotent complete read is narrowed", async () => {
    const sessionTranscript = createModelDouble([transcriptRow()]);
    mockWithDbTx({ sessionTranscript });

    const result = await transcriptSyncService.complete({
      ...TRANSCRIPT_AUTH,
      request: {
        ...TRANSCRIPT_IDENTITY,
        mode: "fullPut",
        planEndOffset: 128,
        sha256: SHA256,
        crc64nvme: "crc",
      },
      deps: transcriptDeps(),
    });

    expect(result).toEqual({
      ok: true,
      value: {
        status: TranscriptUploadStatus.Uploaded,
        syncedByteOffset: 128,
        storedEtag: "etag-1",
        sessionDetailId: SESSION_DETAIL_ID,
      },
    });
    expect(sessionTranscript.returnedColumns).toEqual([
      TRANSCRIPT_SYNC_ROW_COLUMNS,
    ]);
  });

  it("the skip read is narrowed", async () => {
    const sessionTranscript = createModelDouble([transcriptRow()]);
    mockWithDbTx({ sessionTranscript });

    const result = await transcriptSyncService.markPermanentlySkipped({
      ...TRANSCRIPT_AUTH,
      request: {
        ...TRANSCRIPT_IDENTITY,
        sourceHarness: "claude",
        reason: TranscriptSkipReason.TooLarge,
      },
      deps: transcriptDeps(),
    });

    expect(result).toEqual({
      ok: true,
      value: {
        status: TranscriptUploadStatus.Uploaded,
        permanentFailureReason: TranscriptSkipReason.TooLarge,
        sessionDetailId: SESSION_DETAIL_ID,
        // ISS-14763: where the verified archive ends and which content it
        // holds, read off the same row.
        syncedByteOffset: 128,
        rawSha256: SHA256,
      },
    });
    expect(sessionTranscript.returnedColumns).toEqual([
      TRANSCRIPT_SYNC_ROW_COLUMNS,
    ]);
  });
});

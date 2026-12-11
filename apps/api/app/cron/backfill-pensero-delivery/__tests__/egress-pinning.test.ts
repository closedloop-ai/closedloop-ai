import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockDnsLookup } = vi.hoisted(() => ({ mockDnsLookup: vi.fn() }));

vi.mock("node:dns", () => ({ lookup: mockDnsLookup }));

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  const mocked = Object.assign(vi.fn(), { tx: vi.fn() });
  return { ...actual, withDb: mocked };
});

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: vi.fn(),
}));

vi.mock("@repo/pensero/keys", () => ({
  keys: () => ({
    PENSERO_API_TOKEN: undefined,
    PENSERO_API_BASE_URL: "https://pensero.operator-configured.example/api",
  }),
}));

vi.mock("@/lib/crypto/kms-secret", () => ({
  KmsSecretPurpose: { PenseroApiToken: "pensero-api-token" },
  decryptSecret: (ciphertext: string) =>
    Promise.resolve(ciphertext.replace("enc:", "")),
}));

import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { EgressBlockReason } from "@repo/pensero/pinned-egress";
import {
  sweepPenseroDeliveryBackfill,
  validatePenseroDeliveryBackfill,
} from "../service";

const ORG = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-08-04T09:00:00.000Z");
const ORG_TOKEN = "tk_org:sk_orgsecret";

const TENANT_HOST = "pensero.tenant-supplied.example";
const TENANT_BASE = `https://${TENANT_HOST}/api`;

const IPV4 = 4;
const INTERNAL_ANSWER = "127.0.0.1";

let storedBaseUrl: string | null = TENANT_BASE;

function makeFakeDb() {
  return {
    penseroIntegration: {
      findMany: () =>
        Promise.resolve([{ organizationId: ORG, teamIdentifiers: [] }]),
      findUnique: () =>
        Promise.resolve({
          apiTokenEncrypted: `enc:${ORG_TOKEN}`,
          baseUrl: storedBaseUrl,
        }),
    },
    penseroBackfillDay: {
      findMany: () => Promise.resolve([]),
      upsert: () => Promise.resolve({}),
    },
    penseroBackfillCursor: {
      findMany: () => Promise.resolve([]),
      findUnique: () => Promise.resolve(null),
      upsert: () => Promise.resolve({}),
      updateMany: () => Promise.resolve({ count: 1 }),
    },
    deliveryPoint: {
      findMany: () => Promise.resolve([]),
    },
  };
}

function answerWith(address: string): void {
  mockDnsLookup.mockImplementation(
    (
      _hostname: string,
      _options: unknown,
      callback: (
        error: Error | null,
        addresses: { address: string; family: number }[]
      ) => void
    ) => {
      callback(null, [{ address, family: IPV4 }]);
    }
  );
}

describe("Pensero backfill cron egress pinning", () => {
  let globalFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    storedBaseUrl = TENANT_BASE;
    const db = makeFakeDb();
    vi.mocked(withDb).mockImplementation((callback) =>
      Promise.resolve(callback(db as never))
    );
    globalFetch = vi.fn().mockImplementation((url: string | URL) => {
      const query = new URL(String(url)).searchParams;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            start_date: query.get("start_date"),
            end_date: query.get("end_date"),
            users: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );
    });
    vi.stubGlobal("fetch", globalFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    mockDnsLookup.mockReset();
  });

  it("refuses the org's stored base when its DNS answer is internal", async () => {
    answerWith(INTERNAL_ANSWER);

    const summary = await validatePenseroDeliveryBackfill({ now: NOW });

    expect(summary.organizationsConsidered).toBe(1);
    expect(summary.organizationsValidated).toBe(0);
    expect(summary.organizationsFailed).toBe(1);
    expect(mockDnsLookup).toHaveBeenCalledWith(
      TENANT_HOST,
      expect.objectContaining({ all: true }),
      expect.any(Function)
    );
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("reports the refusal as the dominant cause without naming the host, the address or the token", async () => {
    answerWith(INTERNAL_ANSWER);

    const summary = await validatePenseroDeliveryBackfill({ now: NOW });
    const reason = summary.organizationFailureSummary?.reason ?? "";

    expect(reason).toContain(EgressBlockReason.InternalAddress);
    for (const forbidden of [
      TENANT_HOST,
      INTERNAL_ANSWER,
      "sk_orgsecret",
      ORG_TOKEN,
    ]) {
      expect(reason).not.toContain(forbidden);
    }
    expect(JSON.stringify(vi.mocked(log.error).mock.calls)).not.toContain(
      "sk_orgsecret"
    );
  });

  it("does not pin a base that fell back to the operator's env var", async () => {
    storedBaseUrl = null;
    answerWith(INTERNAL_ANSWER);

    const summary = await validatePenseroDeliveryBackfill({ now: NOW });

    expect(summary.organizationsValidated).toBe(1);
    expect(summary.organizationsFailed).toBe(0);
    expect(globalFetch).toHaveBeenCalledTimes(1);
    expect(mockDnsLookup).not.toHaveBeenCalled();
  });

  describe("the scheduled sweep, un-injected", () => {
    it("refuses the org's stored base when its DNS answer is internal", async () => {
      answerWith(INTERNAL_ANSWER);

      const summary = await sweepPenseroDeliveryBackfill({ now: NOW });

      expect(summary.daysAttempted).toBeGreaterThan(0);
      expect(summary.daysSucceeded).toBe(0);
      expect(summary.daysFailed).toBe(summary.daysAttempted);
      expect(summary.dayFailureSummary?.reason).toContain(
        EgressBlockReason.InternalAddress
      );
      expect(mockDnsLookup).toHaveBeenCalledWith(
        TENANT_HOST,
        expect.objectContaining({ all: true }),
        expect.any(Function)
      );
      expect(globalFetch).not.toHaveBeenCalled();
    });

    it("does not pin a base that fell back to the operator's env var", async () => {
      storedBaseUrl = null;
      answerWith(INTERNAL_ANSWER);

      const summary = await sweepPenseroDeliveryBackfill({ now: NOW });

      expect(summary.daysSucceeded).toBeGreaterThan(0);
      expect(summary.daysFailed).toBe(0);
      expect(globalFetch).toHaveBeenCalled();
      expect(mockDnsLookup).not.toHaveBeenCalled();
    });
  });
});

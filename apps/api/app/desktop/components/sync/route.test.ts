import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID } from "@repo/api/src/types/desktop-sync-ack-detail";
import { DesktopComponentsSyncRestErrorCode } from "@repo/api/src/types/desktop-write-lane";
import { SyncedComponentVariantsTruncatedReason } from "@repo/api/src/types/synced-component-content";
import {
  SYNTHETIC_GITHUB_TOKEN,
  SYNTHETIC_GOOGLE_TOKEN,
} from "@repo/lib/security/synthetic-secrets.test-helpers";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  countedEndlessBody,
  maxPullForCap,
  streamRequest,
} from "@/__tests__/utils/bounded-body.test-helpers";
import { AGENT_COMPONENT_SYNC_SCHEMA_VERSION } from "@/lib/desktop-agent-sessions-schema";

const mocks = vi.hoisted(() => ({
  user: { id: "user-1", organizationId: "org-1" },
  sync: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest) =>
      handler({ user: mocks.user, clerkUserId: "clerk-1" }, request),
}));

vi.mock("./service", () => ({
  desktopComponentsSyncService: { sync: mocks.sync },
}));

import { maxDuration, POST } from "./route";

const COMPUTE_TARGET_ID = "11111111-1111-7111-8111-111111111111";
const VALID_BATCH_ID = "22222222-2222-4222-8222-222222222222";

const NUL_CHAR = String.fromCharCode(0);

const ctx = { params: Promise.resolve({}) };

function request(body: unknown) {
  return new NextRequest(
    `https://api.test/desktop/components/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
    { method: "POST", body: JSON.stringify(body) }
  );
}

function payloadWith(component: Record<string, unknown>) {
  return {
    schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
    batchId: VALID_BATCH_ID,
    syncMode: AgentSessionSyncMode.Incremental,
    componentCount: 1,
    components: [component],
  };
}

function validComponent() {
  return {
    externalId: "agent::reviewer",
    componentKind: "agent",
    componentKey: "reviewer",
    contentHash: "hash-primary",
    content: "PRIMARY BODY",
  };
}

describe("POST /desktop/components/sync — untrusted computeTargetId", () => {
  beforeEach(() => {
    mocks.sync.mockReset();
  });

  it("rejects a malformed computeTargetId as a 400 before invoking sync", async () => {
    const response = await POST(
      new NextRequest(
        "https://api.test/desktop/components/sync?computeTargetId=abc",
        {
          method: "POST",
          body: JSON.stringify(payloadWith(validComponent())),
        }
      ),
      ctx
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      success: false,
      error: "computeTargetId must be a UUID",
      details: { reason: DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID },
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});

describe("POST /desktop/components/sync — ISS-5164 route-to-parser wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sync.mockResolvedValue({ ok: true, value: { synced: true } });
  });

  it("hands the service a NUL-free body with the truncation marker and reason intact", async () => {
    const response = await POST(
      request(
        payloadWith({
          externalId: "agent::reviewer",
          componentKind: "agent",
          componentKey: "reviewer",
          contentHash: "hash-primary",
          content: `PRIMARY${NUL_CHAR} BODY`,
          variantsTruncated: true,
          variantsTruncatedReason:
            SyncedComponentVariantsTruncatedReason.FamilyCap,
        })
      ),
      ctx
    );

    expect(response.status).toBe(200);
    expect(mocks.sync).toHaveBeenCalledTimes(1);

    const [syncArgs] = mocks.sync.mock.calls[0];
    const [synced] = syncArgs.payload.components;

    expect(synced.content).not.toContain(NUL_CHAR);
    expect(synced.content).toBe("PRIMARY BODY");

    expect(synced.variantsTruncated).toBe(true);
    expect(synced.variantsTruncatedReason).toBe(
      SyncedComponentVariantsTruncatedReason.FamilyCap
    );

    expect(syncArgs.computeTargetId).toBe(COMPUTE_TARGET_ID);
    expect(syncArgs.organizationId).toBe(mocks.user.organizationId);
    expect(syncArgs.userId).toBe(mocks.user.id);
  });

  it("hands the service secret-redacted primary and variant bodies, and clean ones untouched", async () => {
    const primary = `PRIMARY ${SYNTHETIC_GITHUB_TOKEN}`;
    const variant = `OLD ${SYNTHETIC_GITHUB_TOKEN}`;
    const response = await POST(
      request(
        payloadWith({
          ...validComponent(),
          componentKind: AgentComponentKind.Skill,
          content: primary,
          variants: [
            { contentHash: "hash-secret", content: variant },
            { contentHash: "hash-clean", content: "CLEAN BODY" },
          ],
        })
      ),
      ctx
    );

    expect(response.status).toBe(200);
    const [syncArgs] = mocks.sync.mock.calls[0];
    const [synced] = syncArgs.payload.components;
    expect(synced.content).toBe("PRIMARY [REDACTED:ghp]");
    expect(synced.contentHash).toBe("hash-primary");
    expect(synced.usageScopeHash).toBe(rawSkillUsageDigest(primary));
    const [secretVariant, cleanVariant] = synced.variants;
    expect(secretVariant.content).toBe("OLD [REDACTED:ghp]");
    expect(secretVariant.usageScopeHash).toBe(rawSkillUsageDigest(variant));
    expect(cleanVariant.content).toBe("CLEAN BODY");
    expect(Object.hasOwn(cleanVariant, "usageScopeHash")).toBe(false);
  });

  it("keeps the usage digest a current Desktop sends with an already-redacted body", async () => {
    const sentDigest = "d".repeat(64);
    const sentVariantDigest = "e".repeat(64);
    const response = await POST(
      request(
        payloadWith({
          ...validComponent(),
          componentKind: AgentComponentKind.Skill,
          content: `PRIMARY [REDACTED:ghp] ${SYNTHETIC_GOOGLE_TOKEN}`,
          usageScopeHash: sentDigest,
          variants: [
            {
              contentHash: "hash-variant",
              content: `OLD [REDACTED:ghp] ${SYNTHETIC_GOOGLE_TOKEN}`,
              usageScopeHash: sentVariantDigest,
            },
          ],
        })
      ),
      ctx
    );

    expect(response.status).toBe(200);
    const [syncArgs] = mocks.sync.mock.calls[0];
    const [synced] = syncArgs.payload.components;
    expect(synced.content).toBe(
      "PRIMARY [REDACTED:ghp] [REDACTED:google_oauth_token]"
    );
    expect(synced.usageScopeHash).toBe(sentDigest);
    expect(synced.variants[0].content).toBe(
      "OLD [REDACTED:ghp] [REDACTED:google_oauth_token]"
    );
    expect(synced.variants[0].usageScopeHash).toBe(sentVariantDigest);
  });

  it("rejects a poisoned current-version payload with its parser reason", async () => {
    const response = await POST(
      request({ ...payloadWith(validComponent()), batchId: "not-a-uuid" }),
      ctx
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      success: false,
      error: "Invalid component sync payload",
      code: DesktopComponentsSyncRestErrorCode.ValidationFailed,
      details: { reason: "batch_id_invalid" },
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("rejects a missing schema version with its parser reason", async () => {
    const response = await POST(
      request({
        batchId: VALID_BATCH_ID,
        syncMode: AgentSessionSyncMode.Incremental,
        componentCount: 1,
        components: [validComponent()],
      }),
      ctx
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      success: false,
      error: "Invalid component sync payload",
      code: DesktopComponentsSyncRestErrorCode.ValidationFailed,
      details: { reason: "schema_version_invalid" },
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("rejects a mismatched schema version with a CODED 400, not 422", async () => {
    const response = await POST(
      request({
        ...payloadWith(validComponent()),
        schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION + 1,
      }),
      ctx
    );

    expect(response.status).toBe(400);
    expect(response.status).not.toBe(422);
    expect(await response.json()).toEqual({
      success: false,
      error: "Invalid component sync payload",
      code: DesktopComponentsSyncRestErrorCode.SchemaVersionUnsupported,
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("pins the coded-400 wire spelling the desktop classifier keys on", () => {
    expect(DesktopComponentsSyncRestErrorCode.SchemaVersionUnsupported).toBe(
      "schema_version_unsupported"
    );
    expect(DesktopComponentsSyncRestErrorCode.ValidationFailed).toBe(
      "validation_failed"
    );
  });

  it("accepts the stamped schemaVersion end to end", async () => {
    const response = await POST(
      request({
        ...payloadWith(validComponent()),
        schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
      }),
      ctx
    );

    expect(response.status).toBe(200);
    expect(mocks.sync).toHaveBeenCalledTimes(1);
  });

  it.each([
    { label: "null", schemaVersion: null },
    { label: "a numeric string", schemaVersion: "1" },
    { label: "an object", schemaVersion: {} },
    { label: "an array", schemaVersion: [] },
    { label: "a fraction", schemaVersion: 1.5 },
    { label: "zero", schemaVersion: 0 },
    { label: "a negative version", schemaVersion: -1 },
    {
      label: "a magnitude past the safe-integer range",
      schemaVersion: Number.MAX_SAFE_INTEGER + 1,
    },
  ])(
    "rejects $label schema version as a poison batch, not lane-wide skew",
    async ({ schemaVersion }) => {
      const response = await POST(
        request({ ...payloadWith(validComponent()), schemaVersion }),
        ctx
      );

      expect(response.status).toBe(422);
      expect(response.status).not.toBe(400);
      expect(await response.json()).toEqual({
        success: false,
        error: "Invalid component sync payload",
        code: DesktopComponentsSyncRestErrorCode.ValidationFailed,
        details: { reason: "schema_version_invalid" },
      });
      expect(mocks.sync).not.toHaveBeenCalled();
    }
  );

  it("rejects a future version carrying another invalid field with 422, not 400", async () => {
    const response = await POST(
      request({
        ...payloadWith(validComponent()),
        schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION + 1,
        batchId: "not-a-uuid",
      }),
      ctx
    );

    expect(response.status).toBe(422);
    expect(response.status).not.toBe(400);
    expect(await response.json()).toEqual({
      success: false,
      error: "Invalid component sync payload",
      code: DesktopComponentsSyncRestErrorCode.ValidationFailed,
      details: { reason: "schema_version_invalid" },
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("returns 500 when the service throws after receiving a valid payload", async () => {
    mocks.sync.mockRejectedValueOnce(new Error("sync exploded"));

    const response = await POST(request(payloadWith(validComponent())), ctx);

    expect(mocks.sync).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      success: false,
      error: "Failed to sync component inventory",
    });
  });

  it("cancels an over-cap body instead of buffering it first", async () => {
    const endless = countedEndlessBody(SYNC_REQUEST_MAX_BYTES);

    const response = await POST(
      streamRequest(
        `https://api.test/desktop/components/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
        endless.body
      ) as NextRequest,
      ctx
    );

    expect(response.status).toBe(413);
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(endless.cancelled()).toBe(true);
    expect(endless.bytesPulled()).toBeLessThanOrEqual(
      maxPullForCap(SYNC_REQUEST_MAX_BYTES, 2)
    );
  });

  it("still accepts a body sitting exactly on the cap", async () => {
    const component = {
      externalId: "agent::reviewer",
      componentKind: "agent",
      componentKey: "reviewer",
      contentHash: "hash-primary",
      content: "",
    };
    const under = JSON.stringify(payloadWith(component));
    component.content = "x".repeat(SYNC_REQUEST_MAX_BYTES - under.length);

    const body = JSON.stringify(payloadWith(component));
    expect(Buffer.byteLength(body)).toBe(SYNC_REQUEST_MAX_BYTES);

    const response = await POST(
      new NextRequest(
        `https://api.test/desktop/components/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
        { method: "POST", body }
      ),
      ctx
    );

    expect(response.status).toBe(200);
    expect(mocks.sync).toHaveBeenCalledTimes(1);
  });
});

describe("POST /desktop/components/sync — function ceiling", () => {
  it("declares an explicit duration ceiling above the client timeout", () => {
    expect(maxDuration).toBe(60);
  });
});

const SYNC_REQUEST_MAX_BYTES = 262_144;

function rawSkillUsageDigest(body: string): string {
  return computeDefinitionHash({
    frontmatter: "",
    body,
    kind: AgentComponentKind.Skill,
  }).definitionHash;
}

import { TranscriptForbiddenCode } from "@repo/api/src/types/desktop-transcripts";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: { id: "", organizationId: "" } as {
    id: string;
    organizationId: string;
  },
  presignPutObject: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest) => {
      if (!(mocks.auth.organizationId && mocks.auth.id)) {
        throw new Error("seeded auth must be set before invoking the route");
      }
      return handler({ user: mocks.auth, clerkUserId: null }, request);
    },
}));

vi.mock("@/app/desktop/transcripts/transcript-s3-port", () => ({
  defaultS3Port: {
    createMultipartUpload: vi.fn().mockResolvedValue({ uploadId: "up-new" }),
    copyPart: vi.fn().mockResolvedValue({ partNumber: 1, etag: "copy-etag" }),
    presignUploadPart: vi.fn().mockResolvedValue("https://s3/part"),
    presignPutObject: mocks.presignPutObject,
    listParts: vi.fn().mockResolvedValue([]),
    completeMultipartUpload: vi
      .fn()
      .mockResolvedValue({ etag: "final-etag", checksumCrc64Nvme: "crc-1" }),
    headObject: vi.fn().mockResolvedValue(null),
    abortMultipartUpload: vi.fn().mockResolvedValue(undefined),
  },
}));

import {
  createSyncFixture,
  overLimitValue,
  S3_OBJECT_KEY_MAX_BYTES,
} from "@/__tests__/support/index-key-poison.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { TRANSCRIPT_SYNC_PLAN_MAX_BYTES } from "@/app/desktop/transcripts/sync-plan/max-bytes";
import { POST as syncPlanPost } from "@/app/desktop/transcripts/sync-plan/route";
import { TRANSCRIPT_FILE_KEY_MAX_BYTES } from "@/app/desktop/transcripts/transcript-index-keys";
import { INDEX_KEY_MAX_BYTES } from "@/lib/index-key-projection";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const organizations = createCommittedTestOrganizationTracker();
const ROUTE_URL = "https://api.closedloop.ai/desktop/transcripts/sync-plan";
const PLAN_END_OFFSET = 1000;
const ROUTE_CONTEXT = { params: Promise.resolve({}) };

function overBudget(seed: string, budget: number): string {
  return overLimitValue(seed).slice(0, budget + 64);
}

function planBody(input: {
  computeTargetId: string;
  externalSessionId: string;
  fileKey: string;
}) {
  return {
    ...input,
    sourceHarness: "claude_code",
    sourcePathHash: "path-hash",
    planEndOffset: PLAN_END_OFFSET,
    sha256: "a".repeat(64),
    crc64nvme: "crc-1",
    sourceMtime: new Date(1_700_000_000_000).toISOString(),
  };
}

function readTranscripts(computeTargetId: string) {
  return withDb((db) =>
    db.sessionTranscript.findMany({
      where: { computeTargetId },
      select: {
        externalSessionId: true,
        fileKey: true,
        objectStorageKey: true,
        uploadStatus: true,
        syncedByteOffset: true,
      },
    })
  );
}

describeIfDb("POST /desktop/transcripts/sync-plan — over-long identity", () => {
  beforeEach(() => {
    mocks.presignPutObject.mockReset();
    mocks.presignPutObject.mockResolvedValue("https://s3/put");
  });

  afterEach(async () => {
    mocks.auth.organizationId = "";
    mocks.auth.id = "";
    await organizations.cleanup();
  });

  it("accepts an identity over both projection budgets in a body under the route cap, and persists the projected row", async () => {
    const organizationId = await organizations.create();
    const fixture = await createSyncFixture(organizationId, "iss-8256-route");
    mocks.auth.organizationId = organizationId;
    mocks.auth.id = fixture.userId;

    const externalSessionId = overBudget("iss-8256-sid", INDEX_KEY_MAX_BYTES);
    const fileKey = `subagent:${overBudget(
      "iss-8256-file",
      TRANSCRIPT_FILE_KEY_MAX_BYTES
    )}`;
    const body = planBody({
      computeTargetId: fixture.computeTargetId,
      externalSessionId,
      fileKey,
    });
    const serialized = JSON.stringify(body);

    expect(Buffer.byteLength(externalSessionId, "utf8")).toBeGreaterThan(
      INDEX_KEY_MAX_BYTES
    );
    expect(Buffer.byteLength(fileKey, "utf8")).toBeGreaterThan(
      TRANSCRIPT_FILE_KEY_MAX_BYTES
    );
    expect(Buffer.byteLength(serialized, "utf8")).toBeLessThan(
      TRANSCRIPT_SYNC_PLAN_MAX_BYTES
    );

    const response = await syncPlanPost(
      new NextRequest(ROUTE_URL, { method: "POST", body: serialized }),
      ROUTE_CONTEXT
    );

    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      success: boolean;
      data: { mode: string; url: string; planEndOffset: number };
    };
    expect(payload.success).toBe(true);
    expect(payload.data.mode).toBe("fullPut");
    expect(payload.data.planEndOffset).toBe(PLAN_END_OFFSET);

    const rows = await readTranscripts(fixture.computeTargetId);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row?.uploadStatus).toBe("uploading");
    expect(row?.externalSessionId).not.toBe(externalSessionId);
    expect(row?.fileKey).not.toBe(fileKey);
    expect(
      Buffer.byteLength(row?.externalSessionId ?? "", "utf8")
    ).toBeLessThanOrEqual(INDEX_KEY_MAX_BYTES);
    expect(Buffer.byteLength(row?.fileKey ?? "", "utf8")).toBeLessThanOrEqual(
      TRANSCRIPT_FILE_KEY_MAX_BYTES + "subagent:".length
    );
    expect(row?.objectStorageKey).toContain(row?.externalSessionId ?? "");
    expect(row?.objectStorageKey).not.toContain(externalSessionId);
    expect(
      Buffer.byteLength(row?.objectStorageKey ?? "", "utf8")
    ).toBeLessThanOrEqual(S3_OBJECT_KEY_MAX_BYTES);
    expect(row?.fileKey.startsWith("subagent:")).toBe(true);
    expect(mocks.presignPutObject).toHaveBeenCalledWith(
      expect.objectContaining({ key: row?.objectStorageKey })
    );
  });

  it("denies a same-org caller who does not own the compute target, and writes nothing", async () => {
    const organizationId = await organizations.create();
    const fixture = await createSyncFixture(organizationId, "iss-8256-denied");
    const intruder = await createTestUser(organizationId);
    mocks.auth.organizationId = organizationId;
    mocks.auth.id = intruder.id;

    const response = await syncPlanPost(
      new NextRequest(ROUTE_URL, {
        method: "POST",
        body: JSON.stringify(
          planBody({
            computeTargetId: fixture.computeTargetId,
            externalSessionId: overBudget(
              "iss-8256-denied",
              INDEX_KEY_MAX_BYTES
            ),
            fileKey: "main",
          })
        ),
      }),
      ROUTE_CONTEXT
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(
      expect.objectContaining({
        success: false,
        code: TranscriptForbiddenCode.NotOwned,
      })
    );
    expect(await readTranscripts(fixture.computeTargetId)).toHaveLength(0);
    expect(mocks.presignPutObject).not.toHaveBeenCalled();
  });

  it("re-planning the same over-long identity through the route resolves to the same row", async () => {
    const organizationId = await organizations.create();
    const fixture = await createSyncFixture(organizationId, "iss-8256-replan");
    mocks.auth.organizationId = organizationId;
    mocks.auth.id = fixture.userId;

    const body = planBody({
      computeTargetId: fixture.computeTargetId,
      externalSessionId: overBudget("iss-8256-replan", INDEX_KEY_MAX_BYTES),
      fileKey: "main",
    });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await syncPlanPost(
        new NextRequest(ROUTE_URL, {
          method: "POST",
          body: JSON.stringify(body),
        }),
        ROUTE_CONTEXT
      );
      expect(response.status).toBe(200);
    }

    expect(await readTranscripts(fixture.computeTargetId)).toHaveLength(1);
  });
});

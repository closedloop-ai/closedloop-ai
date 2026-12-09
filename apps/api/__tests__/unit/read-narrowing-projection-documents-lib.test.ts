import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  ArtifactType: { DOCUMENT: "DOCUMENT" },
  LinkType: { PRODUCES: "PRODUCES" },
  Prisma: { JsonNull: Symbol("Prisma.JsonNull") },
}));

vi.mock("@repo/aws", () => ({
  deleteArtifact: vi.fn(),
  getSignedDownloadUrl: vi.fn(),
  getSignedDownloadUrlWithDisposition: vi.fn(),
  getSignedUploadUrl: vi.fn(),
  putAttachmentObject: vi.fn(),
  resolveS3Credentials: vi.fn(),
}));

vi.mock("@repo/aws/keys", () => ({
  keys: () => ({ FILE_ATTACHMENTS_BUCKET: "attachment-bucket" }),
}));

import { ArtifactActivityActorType } from "@repo/api/src/types/artifact-activity";
import {
  ActivityFeedActorKind,
  ActivityFeedItemSource,
} from "@repo/api/src/types/artifact-activity-feed";
import { getSignedDownloadUrlWithDisposition } from "@repo/aws";
import {
  createModelDouble,
  type Row,
} from "@/__tests__/support/read-narrowing-projection.test-db";
import { artifactActivityFeedService } from "@/app/documents/artifact-activity-feed-service";
import { attachmentsService } from "@/app/documents/attachments-service";
import { documentEvaluationService } from "@/app/documents/evaluation-service";
import { mockWithDbAll } from "../utils/db-helpers";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const DOC_ID = "44444444-4444-4444-8444-444444444444";
const ATTACHMENT_ID = "55555555-5555-4555-8555-555555555555";

const mockSignedDownloadUrl = getSignedDownloadUrlWithDisposition as Mock;

function rateLimitRow(overrides: Row = {}): Row {
  return {
    id: "limit-1",
    bucket: "document_attachment_upload_request",
    subject: `${ORG_ID}:${DOC_ID}`,
    requestCount: 60,
    windowStartedAt: new Date("2026-02-01T00:00:00.000Z"),
    windowExpiresAt: new Date("2026-02-01T00:30:00.000Z"),
    updatedAt: new Date("2026-02-01T00:00:00.000Z"),
    ...overrides,
  };
}

function documentArtifactRow(): Row {
  return { id: DOC_ID, organizationId: ORG_ID, type: "DOCUMENT" };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("attachment upload limiter read", () => {
  it("derives retryAfterSeconds from the narrowed limiter row", async () => {
    vi.setSystemTime(new Date("2026-02-01T00:29:31.000Z"));
    const oAuthRateLimit = createModelDouble([rateLimitRow()]);
    mockWithDbAll({
      oAuthRateLimit,
      artifact: createModelDouble([documentArtifactRow()]),
    });

    const result = await attachmentsService.requestDirectUpload(
      DOC_ID,
      ORG_ID,
      "user-1",
      "notes.pdf",
      "application/pdf",
      1024
    );

    expect(result).toEqual({
      ok: false,
      error: { type: "rate_limited", retryAfterSeconds: 29 },
    });
    vi.useRealTimers();
  });

  it("reads only the three limiter columns, never the window bookkeeping", async () => {
    vi.setSystemTime(new Date("2026-02-01T00:29:31.000Z"));
    const oAuthRateLimit = createModelDouble([rateLimitRow()]);
    mockWithDbAll({
      oAuthRateLimit,
      artifact: createModelDouble([documentArtifactRow()]),
    });

    await attachmentsService.requestDirectUpload(
      DOC_ID,
      ORG_ID,
      "user-1",
      "notes.pdf",
      "application/pdf",
      1024
    );

    expect(oAuthRateLimit.returnedColumns).toEqual([
      ["id", "requestCount", "windowExpiresAt"],
      ["id", "requestCount", "windowExpiresAt"],
    ]);
    vi.useRealTimers();
  });
});

describe("attachment download read", () => {
  it("presigns with the three columns the narrowed row carries", async () => {
    mockSignedDownloadUrl.mockResolvedValue("https://s3.example/signed");
    const fileAttachment = createModelDouble([
      {
        id: ATTACHMENT_ID,
        artifactId: DOC_ID,
        bucket: "attachment-bucket",
        key: "orgs/acme/notes.pdf",
        filename: "notes.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
        purpose: "context",
        createdAt: new Date("2026-02-01T00:00:00.000Z"),
        createdById: "user-1",
        reconciledAt: new Date("2026-02-01T00:00:00.000Z"),
        reconcileAbsent: false,
      },
    ]);
    mockWithDbAll({
      artifact: createModelDouble([documentArtifactRow()]),
      fileAttachment,
    });

    const result = await attachmentsService.getDownloadUrl(
      DOC_ID,
      ORG_ID,
      ATTACHMENT_ID
    );

    expect(mockSignedDownloadUrl).toHaveBeenCalledWith(
      "orgs/acme/notes.pdf",
      "notes.pdf",
      3600,
      "attachment-bucket"
    );
    expect(result).toEqual({ downloadUrl: "https://s3.example/signed" });
    expect(fileAttachment.returnedColumns).toEqual([
      ["bucket", "filename", "key"],
    ]);
  });
});

describe("document rating summary read", () => {
  it("renders the caller's own rating from the narrowed row", async () => {
    const artifactRating = createModelDouble([
      {
        id: "rating-1",
        artifactId: DOC_ID,
        userId: "user-1",
        organizationId: ORG_ID,
        score: 4,
        comment: "reads well",
        artifactVersion: 3,
        createdAt: new Date("2026-02-01T00:00:00.000Z"),
        updatedAt: new Date("2026-02-02T00:00:00.000Z"),
      },
    ]);
    mockWithDbAll({
      artifactRating: {
        ...artifactRating,
        aggregate: vi.fn(() => Promise.resolve({ _avg: { score: 4 } })),
        count: vi.fn(() => Promise.resolve(1)),
      },
    });

    const summary = await documentEvaluationService.getRating(
      DOC_ID,
      "user-1",
      ORG_ID
    );

    expect(summary).toEqual({
      average: 4,
      count: 1,
      userRating: {
        id: "rating-1",
        userId: "user-1",
        score: 4,
        comment: "reads well",
        documentVersion: 3,
        createdAt: new Date("2026-02-01T00:00:00.000Z"),
        updatedAt: new Date("2026-02-02T00:00:00.000Z"),
      },
    });
    expect(artifactRating.returnedColumns).toEqual([
      [
        "id",
        "userId",
        "score",
        "comment",
        "artifactVersion",
        "createdAt",
        "updatedAt",
      ],
    ]);
  });
});

describe("artifact activity feed event projection", () => {
  it("projects a stored event without restating the feed's own scope", async () => {
    const artifactActivityEvent = createModelDouble([
      {
        id: "event-1",
        organizationId: ORG_ID,
        artifactId: DOC_ID,
        actorType: ArtifactActivityActorType.User,
        actorId: "user-1",
        action: "status_changed",
        before: { status: "TODO" },
        after: { status: "IN_PROGRESS" },
        createdAt: new Date("2026-02-01T00:00:00.000Z"),
      },
    ]);
    mockWithDbAll({
      artifact: createModelDouble([]),
      artifactActivityEvent,
      documentVersion: createModelDouble([]),
      artifactLink: createModelDouble([]),
      commentThread: createModelDouble([]),
      loop: createModelDouble([]),
    });

    const feed = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG_ID,
        artifactId: DOC_ID,
      }
    );

    expect(feed.items).toEqual([
      {
        id: `${ActivityFeedItemSource.Event}:event-1`,
        source: ActivityFeedItemSource.Event,
        action: "status_changed",
        actor: { kind: ActivityFeedActorKind.Human, id: "user-1" },
        before: { status: "TODO" },
        after: { status: "IN_PROGRESS" },
        payload: null,
        createdAt: new Date("2026-02-01T00:00:00.000Z"),
      },
    ]);
    expect(artifactActivityEvent.returnedColumns).toEqual([
      ["id", "action", "actorType", "actorId", "before", "after", "createdAt"],
    ]);
  });
});

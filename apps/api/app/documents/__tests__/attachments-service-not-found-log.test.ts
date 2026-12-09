import { AttachmentPurpose } from "@repo/api/src/types/attachment";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupUploadDb } from "@/__tests__/support/documents/attachments-service.test-db";
import {
  ORG_ID,
  USER_ID,
} from "@/__tests__/support/documents/attachments-service.test-fixtures";
import {
  attachmentsService,
  DOCUMENT_NOT_FOUND_ERROR,
} from "../attachments-service";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  ArtifactType: {
    DOCUMENT: "DOCUMENT",
    BRANCH: "BRANCH",
    DEPLOYMENT: "DEPLOYMENT",
  },
}));

vi.mock("@/app/documents/attachment-byte-budget", async () =>
  (
    await import(
      "@/__tests__/support/documents/attachment-byte-budget.test-mocks"
    )
  ).admitAllByteBudgetMock()
);

vi.mock("@repo/aws", () => ({
  deleteArtifact: vi.fn(),
  getSignedDownloadUrl: vi.fn(),
  getSignedDownloadUrlWithDisposition: vi.fn(),
  getSignedUploadUrl: vi.fn(),
  putAttachmentObject: vi.fn(),
  resolveS3Credentials: vi.fn(),
}));

vi.mock("@repo/aws/keys", () => ({
  keys: () => ({
    FILE_ATTACHMENTS_BUCKET: process.env.FILE_ATTACHMENTS_BUCKET,
  }),
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

describe("attachmentsService.requestDirectUpload document-not-found log", () => {
  const originalBucket = process.env.FILE_ATTACHMENTS_BUCKET;

  beforeEach(() => {
    process.env.FILE_ATTACHMENTS_BUCKET = "test-bucket";
  });

  afterEach(() => {
    if (originalBucket === undefined) {
      Reflect.deleteProperty(process.env, "FILE_ATTACHMENTS_BUCKET");
    } else {
      process.env.FILE_ATTACHMENTS_BUCKET = originalBucket;
    }
  });

  it.each([AttachmentPurpose.Context, AttachmentPurpose.Inline])(
    "logs the reason when a %s upload names an id that is not a document",
    async (purpose) => {
      setupUploadDb({ artifactId: null });

      await expect(
        attachmentsService.requestDirectUpload(
          "feature-artifact-id",
          ORG_ID,
          USER_ID,
          "diagram.png",
          "image/png",
          4096,
          purpose
        )
      ).rejects.toThrow(DOCUMENT_NOT_FOUND_ERROR);

      expect(vi.mocked(log.warn)).toHaveBeenCalledWith(
        "[attachments-service] Attachment upload document not found",
        {
          documentId: "feature-artifact-id",
          mimeType: "image/png",
          purpose,
          reason: "document_not_found",
          sizeBytes: 4096,
        }
      );
    }
  );
});

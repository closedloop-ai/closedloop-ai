import type { Document } from "@repo/api/src/types/document";
import { Status } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

vi.mock("@repo/ai/server", () => ({
  escapeXmlClosingTags: (text: string) => text,
  generateText: vi.fn(),
  models: { sonnet: "sonnet" },
}));

vi.mock("@repo/database", () => {
  const tx = vi.fn();
  const withDbFn = Object.assign(vi.fn(), { tx });
  return { withDb: withDbFn };
});

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("../document-service", () => ({
  documentService: { findByIdSimple: vi.fn() },
}));

vi.mock("../document-version-service", () => ({
  documentVersionService: { getLatest: vi.fn() },
}));

vi.mock("../room-utils", () => ({
  deleteDocumentRoom: vi.fn(),
  resetMergedDocumentRoom: vi.fn(),
}));

vi.mock("../../doc-sync/internal/publish-latest-queue", () => ({
  enqueuePublishLatestTx: vi.fn(),
}));

vi.mock("../sanitize-content", () => ({
  sanitizeAndLog: (content: string) => content,
}));

import { generateText } from "@repo/ai/server";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { enqueuePublishLatestTx } from "../../doc-sync/internal/publish-latest-queue";
import { documentService } from "../document-service";
import { documentVersionService } from "../document-version-service";
import {
  documentMergeService,
  MERGE_REQUEST_TIMEOUT_MS,
} from "../merge-service";
import { deleteDocumentRoom, resetMergedDocumentRoom } from "../room-utils";

const mockEnqueuePublishLatestTx = vi.mocked(enqueuePublishLatestTx);
const mockResetMergedDocumentRoom = vi.mocked(resetMergedDocumentRoom);
const mockGenerateText = generateText as unknown as Mock;
const mockWithDbTx = (withDb as unknown as { tx: Mock }).tx;
const mockFindByIdSimple = documentService.findByIdSimple as unknown as Mock;
const mockGetLatest = documentVersionService.getLatest as unknown as Mock;
const mockDeleteDocumentRoom = deleteDocumentRoom as unknown as Mock;
const mockLogError = log.error as unknown as Mock;

const ORG_ID = "org-1";
const USER_ID = "user-1";
const PRIMARY_ID = "primary-doc";
const SECONDARY_ID = "secondary-doc";
const SECONDARY_SLUG = "secondary-slug";

function makeDoc(overrides: Record<string, unknown>): Document {
  return {
    id: "doc",
    organizationId: ORG_ID,
    projectId: "proj-1",
    type: "PRD",
    slug: "slug",
    latestVersion: 1,
    ...overrides,
  } as unknown as Document;
}

const primaryDoc = makeDoc({ id: PRIMARY_ID, slug: "primary-slug" });
const secondaryDoc = makeDoc({ id: SECONDARY_ID, slug: SECONDARY_SLUG });
const mergedDoc = makeDoc({
  id: PRIMARY_ID,
  slug: "primary-slug",
  latestVersion: 2,
});

describe("documentMergeService.merge", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockFindByIdSimple.mockImplementation((id: string) => {
      if (id === PRIMARY_ID) {
        return primaryDoc;
      }
      if (id === SECONDARY_ID) {
        return secondaryDoc;
      }
      return null;
    });
    mockGetLatest.mockResolvedValue({ content: "some content" });
    mockGenerateText.mockResolvedValue({
      text: "merged content",
      finishReason: "stop",
    });
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => unknown) =>
        callback({
          documentDetail: {
            findUnique: vi.fn().mockResolvedValue({ latestVersion: 1 }),
            update: vi.fn().mockResolvedValue({}),
          },
          documentVersion: { create: vi.fn().mockResolvedValue({}) },
          artifact: { delete: vi.fn().mockResolvedValue({}) },
        })
    );
    mockEnqueuePublishLatestTx.mockResolvedValue(undefined);
  });

  it("records the primary's publish request in the merge transaction, then resets its room with the merged document (PLN-2245 T-2.2)", async () => {
    const events: string[] = [];
    const tx = {
      documentDetail: {
        findUnique: vi.fn().mockResolvedValue({ latestVersion: 1 }),
        update: vi.fn().mockResolvedValue({}),
      },
      documentVersion: { create: vi.fn().mockResolvedValue({}) },
      artifact: { delete: vi.fn().mockResolvedValue({}) },
    };
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => unknown) => {
        const result = await callback(tx);
        events.push("commit");
        return result;
      }
    );
    mockEnqueuePublishLatestTx.mockImplementation(() => {
      events.push("enqueue");
      return Promise.resolve();
    });
    mockResetMergedDocumentRoom.mockImplementation(() => {
      events.push("reset");
    });
    mockFindByIdSimple.mockImplementation((id: string) =>
      id === PRIMARY_ID ? mergedDoc : secondaryDoc
    );

    const result = await documentMergeService.merge(
      PRIMARY_ID,
      SECONDARY_ID,
      ORG_ID,
      USER_ID
    );

    expect(result.ok).toBe(true);
    expect(mockEnqueuePublishLatestTx).toHaveBeenCalledExactlyOnceWith(tx, {
      organizationId: ORG_ID,
      artifactId: PRIMARY_ID,
    });
    expect(mockResetMergedDocumentRoom).toHaveBeenCalledExactlyOnceWith(
      mergedDoc
    );
    expect(events).toEqual(["enqueue", "commit", "reset"]);
  });

  it("merges, deletes the secondary room, and returns the updated primary", async () => {
    mockFindByIdSimple.mockImplementation((id: string) => {
      if (id === PRIMARY_ID) {
        return mergedDoc;
      }
      if (id === SECONDARY_ID) {
        return secondaryDoc;
      }
      return null;
    });

    const result = await documentMergeService.merge(
      PRIMARY_ID,
      SECONDARY_ID,
      ORG_ID,
      USER_ID
    );

    expect(result.ok).toBe(true);
    expect(mockDeleteDocumentRoom).toHaveBeenCalledWith(ORG_ID, SECONDARY_SLUG);
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it("bounds the generation with the merge request deadline", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");

    await documentMergeService.merge(PRIMARY_ID, SECONDARY_ID, ORG_ID, USER_ID);

    expect(timeoutSpy).toHaveBeenCalledWith(MERGE_REQUEST_TIMEOUT_MS);
    const call = mockGenerateText.mock.calls[0]?.[0] as {
      abortSignal?: AbortSignal;
    };
    expect(call.abortSignal).toBe(timeoutSpy.mock.results[0]?.value);
    expect(call.abortSignal?.aborted).toBe(false);

    timeoutSpy.mockRestore();
  });

  it("returns NotFound without deleting the room when the commit reports the detail row is gone", async () => {
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => unknown) =>
        callback({
          documentDetail: {
            findUnique: vi.fn().mockResolvedValue(null),
            update: vi.fn(),
          },
          documentVersion: { create: vi.fn() },
          artifact: { delete: vi.fn() },
        })
    );

    const result = await documentMergeService.merge(
      PRIMARY_ID,
      SECONDARY_ID,
      ORG_ID,
      USER_ID
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(Status.NotFound);
    }
    expect(mockDeleteDocumentRoom).not.toHaveBeenCalled();
    expect(mockEnqueuePublishLatestTx).not.toHaveBeenCalled();
    expect(mockResetMergedDocumentRoom).not.toHaveBeenCalled();
  });
});

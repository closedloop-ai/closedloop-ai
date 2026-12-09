import { Result } from "@repo/api/src/types/result";
import type { TransactionClient } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule();
});

vi.mock("./comment-command-pipeline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./comment-command-pipeline")>()),
  runCommentCommand: vi.fn(),
}));

vi.mock("./comment-command-lookup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./comment-command-lookup")>()),
  findCommentOnTarget: vi.fn(),
}));

vi.mock(
  "@/app/integrations/github/issue-sync/comment-publication-service",
  () => ({
    publicationService: { enqueue: vi.fn() },
  })
);

vi.mock("@/app/notifications/service/deleted-comments", () => ({
  refreshCommentNotificationSnippets: vi.fn(),
  scrubDeletedCommentNotifications: vi.fn(),
}));

vi.mock("./comment-attachment-commands", () => ({
  deleteAttachmentObjects: vi.fn(),
  removeCommentAttachmentRows: vi.fn().mockResolvedValue([]),
}));

import { publicationService } from "@/app/integrations/github/issue-sync/comment-publication-service";
import { findCommentOnTarget } from "./comment-command-lookup";
import { runCommentCommand } from "./comment-command-pipeline";
import { deleteComment } from "./comment-edit-commands";
import { CommentArtifactType } from "./comment-target";

const ORG_ID = "5a3e1d20-0000-7000-8000-000000000001";
const ARTIFACT_ID = "5a3e1d20-0000-7000-8000-000000000002";
const USER_ID = "5a3e1d20-0000-7000-8000-000000000003";
const THREAD_ID = "5a3e1d20-0000-7000-8000-000000000004";
const ROOT_ID = "5a3e1d20-0000-7000-8000-000000000005";
const REPLY_ID = "5a3e1d20-0000-7000-8000-000000000006";

const target = {
  organizationId: ORG_ID,
  artifactId: ARTIFACT_ID,
  artifactType: CommentArtifactType.Session,
};
const viewer = { organizationId: ORG_ID, userId: USER_ID };

function fakeTx(mappedCommentIds: string[]) {
  const findMany = vi
    .fn()
    .mockResolvedValue(mappedCommentIds.map((commentId) => ({ commentId })));
  const tx = {
    comment: {
      findMany: vi.fn().mockResolvedValue([{ id: ROOT_ID }, { id: REPLY_ID }]),
      updateMany: vi.fn().mockResolvedValue({ count: 2 }),
      update: vi.fn().mockResolvedValue({ id: REPLY_ID }),
    },
    gitHubIssueCommentMirror: { findMany },
  } as unknown as TransactionClient;
  return { tx, findMany };
}

async function runDelete(tx: TransactionClient) {
  await deleteComment({ viewer, target, commentId: ROOT_ID });
  const command = vi.mocked(runCommentCommand).mock.calls[0]?.[0];
  if (!command) {
    throw new Error("deleteComment did not run its command");
  }
  return command.write(tx, { anchor: null });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(runCommentCommand).mockResolvedValue(Result.ok({ deleted: true }));
  vi.mocked(findCommentOnTarget).mockResolvedValue(
    Result.ok({
      threadId: THREAD_ID,
      commentId: ROOT_ID,
      authorId: USER_ID,
      isRoot: true,
      threadAuthorId: USER_ID,
      syncStates: [],
    })
  );
});

describe("deleteComment GitHub publication", () => {
  it("looks up mappings once and enqueues nothing when no removed comment is mirrored", async () => {
    const { tx, findMany } = fakeTx([]);

    const result = await runDelete(tx);

    expect(result.ok).toBe(true);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        organizationId: ORG_ID,
        commentId: { in: [ROOT_ID, REPLY_ID] },
        issueMirror: { organizationId: ORG_ID, artifactId: ARTIFACT_ID },
      },
      select: { commentId: true },
    });
    expect(publicationService.enqueue).not.toHaveBeenCalled();
  });

  it("enqueues a delete only for the removed comments that are mirrored", async () => {
    const { tx } = fakeTx([REPLY_ID]);

    await runDelete(tx);

    expect(publicationService.enqueue).toHaveBeenCalledTimes(1);
    expect(publicationService.enqueue).toHaveBeenCalledWith({
      organizationId: ORG_ID,
      actorId: USER_ID,
      artifactId: ARTIFACT_ID,
      commentId: REPLY_ID,
      body: "",
      operation: "delete",
    });
  });
});

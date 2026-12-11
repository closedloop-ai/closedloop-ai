import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import {
  type CommentAttachmentDto,
  CommentReactionEmoji,
  type CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FULL_CAPABILITIES,
  makeComment,
  makeThread,
  NO_PERMISSIONS,
} from "../../components/comments/comments-pane.fixtures";
import { attachActionKey } from "../../components/comments/comments-pane-model";
import { openDownloadUrl } from "../../lib/open-download-url";
import { uploadToS3 } from "../../lib/s3-upload";
import { createWrapper } from "../../test-utils";
import type { ArtifactCommentsStore } from "../artifact-comments-store";
import { useArtifactCommentWrites } from "../use-artifact-comment-writes";
import { ARTIFACT_ID, fakeCommentsSource } from "./comments-test-source";

vi.mock("../../lib/s3-upload", () => ({ uploadToS3: vi.fn() }));
vi.mock("../../lib/open-download-url", () => ({ openDownloadUrl: vi.fn() }));

const START = { scope: "scope", startedAt: 1 };
const THREAD_ID = "thread-1";
const COMMENT_ID = "comment-1";

const heldThread = makeThread({
  comments: [
    makeComment({ body: "held", id: COMMENT_ID, threadId: THREAD_ID }),
  ],
  id: THREAD_ID,
});

function setup() {
  const dataSource = fakeCommentsSource();
  const store = {
    begin: vi.fn<ArtifactCommentsStore["begin"]>(() => START),
    held: vi.fn<ArtifactCommentsStore["held"]>(() => ({
      artifactId: ARTIFACT_ID,
      capabilities: FULL_CAPABILITIES,
      threads: [heldThread],
    })),
    remove: vi.fn<ArtifactCommentsStore["remove"]>(),
    upsert: vi.fn<ArtifactCommentsStore["upsert"]>(),
  } satisfies ArtifactCommentsStore;
  const hook = renderHook(
    () =>
      useArtifactCommentWrites({
        artifactId: ARTIFACT_ID,
        dataSource,
        store,
        target: { id: ARTIFACT_ID },
      }),
    { wrapper: createWrapper() }
  );
  return { dataSource, hook, store };
}

function file(name: string): File {
  return new File([name], name, { type: "application/pdf" });
}

const CONFIRMED: Record<string, CommentThreadDto> = {
  "att-1": makeThread({ id: "new", revision: 2 }),
  "att-2": makeThread({ id: "new", revision: 3 }),
};

function confirmedWith(id: string): CommentThreadDto {
  const thread = CONFIRMED[id];
  if (!thread) {
    throw new Error(`no confirmation for ${id}`);
  }
  return thread;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("useArtifactCommentWrites: reactions", () => {
  it("adds a reaction the viewer lacks and removes one they had, patching the thread from each answer", async () => {
    const { dataSource, hook, store } = setup();
    const added = makeThread({ id: THREAD_ID, revision: 2 });
    const removed = makeThread({ id: THREAD_ID, revision: 3 });
    dataSource.react.mockResolvedValue(added);
    dataSource.unreact.mockResolvedValue(removed);
    const { writes } = hook.result.current;

    await writes.onToggleReaction({
      commentId: COMMENT_ID,
      emoji: CommentReactionEmoji.ThumbsUp,
      reacted: false,
    });
    await writes.onToggleReaction({
      commentId: COMMENT_ID,
      emoji: CommentReactionEmoji.Heart,
      reacted: true,
    });

    expect(dataSource.react).toHaveBeenCalledWith(
      COMMENT_ID,
      CommentReactionEmoji.ThumbsUp
    );
    expect(dataSource.unreact).toHaveBeenCalledWith(
      COMMENT_ID,
      CommentReactionEmoji.Heart
    );
    expect(store.upsert).toHaveBeenNthCalledWith(1, START, added);
    expect(store.upsert).toHaveBeenNthCalledWith(2, START, removed);
  });
});

describe("useArtifactCommentWrites: attachments", () => {
  it("uploads a new thread's files to its root comment in order, never sending them with the create", async () => {
    const { dataSource, hook, store } = setup();
    const created = makeThread({
      comments: [makeComment({ body: "root", id: "root-1", threadId: "new" })],
      id: "new",
    });
    dataSource.createThread.mockResolvedValue(created);
    dataSource.startAttachmentUpload
      .mockResolvedValueOnce({
        attachmentId: "att-1",
        uploadUrl: "https://s3/1",
      })
      .mockResolvedValueOnce({
        attachmentId: "att-2",
        uploadUrl: "https://s3/2",
      });
    dataSource.completeAttachmentUpload.mockImplementation((id) =>
      Promise.resolve(confirmedWith(id))
    );
    const first = file("a.pdf");
    const second = file("b.pdf");

    await hook.result.current.writes.onCreateThread({
      anchor: { kind: CommentAnchorKind.Artifact },
      attachments: [first, second],
      body: "with files",
    });

    expect(dataSource.createThread.mock.calls[0]?.[1]).not.toHaveProperty(
      "attachments"
    );
    await waitFor(() =>
      expect(dataSource.completeAttachmentUpload).toHaveBeenCalledTimes(2)
    );
    expect(dataSource.startAttachmentUpload.mock.calls).toEqual([
      ["root-1", { mimeType: "application/pdf", name: "a.pdf", size: 5 }],
      ["root-1", { mimeType: "application/pdf", name: "b.pdf", size: 5 }],
    ]);
    expect(vi.mocked(uploadToS3).mock.calls).toEqual([
      ["https://s3/1", first, "application/pdf"],
      ["https://s3/2", second, "application/pdf"],
    ]);
    expect(store.upsert.mock.calls).toEqual([
      [START, created],
      [START, confirmedWith("att-1")],
      [START, confirmedWith("att-2")],
    ]);
  });

  it("uploads a reply's files to the reply the viewer wrote, not another reply that landed with it", async () => {
    const { dataSource, hook } = setup();
    dataSource.reply.mockResolvedValue(
      makeThread({
        comments: [
          heldThread.comments[0] ?? makeComment({ body: "held" }),
          makeComment({ body: "mine", id: "mine", threadId: THREAD_ID }),
          makeComment({
            body: "theirs",
            id: "theirs",
            permissions: NO_PERMISSIONS,
            threadId: THREAD_ID,
          }),
        ],
        id: THREAD_ID,
      })
    );
    dataSource.startAttachmentUpload.mockResolvedValue({
      attachmentId: "att-1",
      uploadUrl: "https://s3/1",
    });
    dataSource.completeAttachmentUpload.mockResolvedValue(heldThread);

    await hook.result.current.writes.onReply(THREAD_ID, {
      attachments: [file("a.pdf")],
      body: "reply",
    });

    await waitFor(() =>
      expect(dataSource.startAttachmentUpload).toHaveBeenCalledWith("mine", {
        mimeType: "application/pdf",
        name: "a.pdf",
        size: 5,
      })
    );
  });

  it("uploads a retried reply's files to the reply its lost first send wrote, once a refresh already holds it", async () => {
    const { dataSource, hook, store } = setup();
    const replied = makeThread({
      comments: [
        heldThread.comments[0] ?? makeComment({ body: "held" }),
        makeComment({ body: "mine", id: "mine", threadId: THREAD_ID }),
      ],
      id: THREAD_ID,
    });
    dataSource.reply
      .mockImplementationOnce(() => {
        store.held.mockReturnValue({
          artifactId: ARTIFACT_ID,
          capabilities: FULL_CAPABILITIES,
          threads: [replied],
        });
        return Promise.reject(new Error("502"));
      })
      .mockResolvedValueOnce(replied);
    dataSource.startAttachmentUpload.mockResolvedValue({
      attachmentId: "att-1",
      uploadUrl: "https://s3/1",
    });
    dataSource.completeAttachmentUpload.mockResolvedValue(replied);
    const draft = { attachments: [file("a.pdf")], body: "reply" };

    await expect(
      hook.result.current.writes.onReply(THREAD_ID, draft)
    ).rejects.toThrow("502");
    await hook.result.current.writes.onReply(THREAD_ID, draft);

    const [first, retry] = dataSource.reply.mock.calls;
    expect(retry?.[1].clientId).toBe(first?.[1].clientId);
    await waitFor(() =>
      expect(dataSource.startAttachmentUpload).toHaveBeenCalledWith("mine", {
        mimeType: "application/pdf",
        name: "a.pdf",
        size: 5,
      })
    );
  });

  it("keeps a reply posted when its file fails to upload, and releases the upload's pending key", async () => {
    const { dataSource, hook } = setup();
    dataSource.reply.mockResolvedValue(
      makeThread({
        comments: [
          makeComment({ body: "mine", id: "mine", threadId: THREAD_ID }),
        ],
        id: THREAD_ID,
      })
    );
    dataSource.startAttachmentUpload.mockRejectedValue(new Error("refused"));

    await expect(
      hook.result.current.writes.onReply(THREAD_ID, {
        attachments: [file("a.pdf")],
        body: "reply",
      })
    ).resolves.toBeUndefined();

    await waitFor(() =>
      expect(dataSource.startAttachmentUpload).toHaveBeenCalledTimes(1)
    );
    await waitFor(() =>
      expect(hook.result.current.pendingKeys).not.toContain(
        attachActionKey("mine", 1)
      )
    );
    expect(dataSource.completeAttachmentUpload).not.toHaveBeenCalled();
  });

  it("saves an edit's text, then takes its removed files off and uploads its added ones to the comment", async () => {
    const { dataSource, hook, store } = setup();
    const edited = makeThread({ id: THREAD_ID, revision: 2 });
    const detached = makeThread({ id: THREAD_ID, revision: 3 });
    dataSource.update.mockResolvedValue(edited);
    dataSource.removeAttachment.mockResolvedValue(detached);
    dataSource.startAttachmentUpload.mockResolvedValue({
      attachmentId: "att-1",
      uploadUrl: "https://s3/1",
    });
    dataSource.completeAttachmentUpload.mockImplementation((id) =>
      Promise.resolve(confirmedWith(id))
    );
    const added = file("a.pdf");

    await hook.result.current.writes.onEdit(COMMENT_ID, {
      attachments: [added],
      body: "edited",
      expectedRevision: 1,
      removedAttachmentIds: ["old-1"],
    });

    expect(dataSource.update).toHaveBeenCalledWith(COMMENT_ID, {
      body: "edited",
      expectedRevision: 1,
    });
    await waitFor(() =>
      expect(dataSource.completeAttachmentUpload).toHaveBeenCalledTimes(1)
    );
    expect(dataSource.removeAttachment).toHaveBeenCalledWith("old-1");
    expect(dataSource.startAttachmentUpload).toHaveBeenCalledWith(COMMENT_ID, {
      mimeType: "application/pdf",
      name: "a.pdf",
      size: 5,
    });
    expect(vi.mocked(uploadToS3)).toHaveBeenCalledWith(
      "https://s3/1",
      added,
      "application/pdf"
    );
    expect(store.upsert.mock.calls).toEqual([
      [START, edited],
      [START, detached],
      [START, confirmedWith("att-1")],
    ]);
  });

  it("uploads a second edit's files while the first edit's files are still uploading to the same comment", async () => {
    const { dataSource, hook } = setup();
    dataSource.update.mockResolvedValue(
      makeThread({ id: THREAD_ID, revision: 2 })
    );
    let startFirst: (started: {
      attachmentId: string;
      uploadUrl: string;
    }) => void = () => undefined;
    dataSource.startAttachmentUpload
      .mockReturnValueOnce(
        new Promise((resolve) => {
          startFirst = resolve;
        })
      )
      .mockResolvedValueOnce({
        attachmentId: "att-2",
        uploadUrl: "https://s3/2",
      });
    dataSource.completeAttachmentUpload.mockImplementation((id) =>
      Promise.resolve(confirmedWith(id))
    );
    const { writes } = hook.result.current;

    await writes.onEdit(COMMENT_ID, {
      attachments: [file("a.pdf")],
      body: "first",
      expectedRevision: 1,
    });
    await writes.onEdit(COMMENT_ID, {
      attachments: [file("b.pdf")],
      body: "second",
      expectedRevision: 2,
    });

    await waitFor(() =>
      expect(dataSource.completeAttachmentUpload).toHaveBeenCalledWith("att-2")
    );
    startFirst({ attachmentId: "att-1", uploadUrl: "https://s3/1" });
    await waitFor(() =>
      expect(dataSource.completeAttachmentUpload).toHaveBeenCalledWith("att-1")
    );
    expect(
      dataSource.startAttachmentUpload.mock.calls.map(([, { name }]) => name)
    ).toEqual(["a.pdf", "b.pdf"]);
  });

  it("changes no file when the edit's text is refused", async () => {
    const { dataSource, hook } = setup();
    dataSource.update.mockRejectedValue(new Error("refused"));

    await expect(
      hook.result.current.writes.onEdit(COMMENT_ID, {
        attachments: [file("a.pdf")],
        body: "edited",
        expectedRevision: 1,
        removedAttachmentIds: ["old-1"],
      })
    ).rejects.toThrow("refused");

    expect(dataSource.removeAttachment).not.toHaveBeenCalled();
    expect(dataSource.startAttachmentUpload).not.toHaveBeenCalled();
  });

  it("opens a file at the signed URL its download route answers", async () => {
    const { dataSource, hook } = setup();
    dataSource.attachmentDownloadUrl.mockResolvedValue("https://signed/a.pdf");
    const attachment: CommentAttachmentDto = {
      downloadPath: "/comments/attachments/att-1",
      id: "att-1",
      mimeType: "application/pdf",
      name: "a.pdf",
      size: 5,
    };

    await hook.result.current.writes.onOpenAttachment(attachment);

    expect(dataSource.attachmentDownloadUrl).toHaveBeenCalledWith("att-1");
    expect(openDownloadUrl).toHaveBeenCalledWith("https://signed/a.pdf");
  });
});

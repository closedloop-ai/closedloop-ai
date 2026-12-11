import {
  InlineImageResolveSkipReason,
  MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE,
} from "@repo/api/src/types/attachment";
import { CommentSurface, ThreadStatus } from "@repo/api/src/types/comment";
import { CommentReactionEmoji } from "@repo/api/src/types/comment-thread-dto";
import { describe, expect, it, vi } from "vitest";
import {
  FULL_CAPABILITIES,
  makeThread,
} from "../../components/comments/comments-pane.fixtures";
import {
  CommentsResponseInvalidError,
  createHttpCommentsDataSource,
} from "../comments-data-source";
import { ARTIFACT_ID } from "./comments-test-source";

function client(body: unknown) {
  return {
    get: vi.fn((_path: string, _options?: unknown) => Promise.resolve(body)),
    post: vi.fn((_path: string, _data: unknown) => Promise.resolve(body)),
    patch: vi.fn((_path: string, _data: unknown) => Promise.resolve(body)),
    put: vi.fn((_path: string, _data: unknown) => Promise.resolve(body)),
    delete: vi.fn((_path: string) => Promise.resolve(body)),
  };
}

describe("createHttpCommentsDataSource", () => {
  it("reads a page from the unified list route with its filters", async () => {
    const page = {
      artifactId: ARTIFACT_ID,
      capabilities: FULL_CAPABILITIES,
      threads: [makeThread({ id: "thread-1" })],
      nextCursor: null,
    };
    const api = client(page);

    const read = await createHttpCommentsDataSource(api).list("ext-1", {
      cursor: "c1",
      surface: CommentSurface.SessionDetail,
      status: ThreadStatus.Open,
    });

    expect(read).toEqual(page);
    expect(api.get).toHaveBeenCalledWith(
      "/artifacts/ext-1/comments?surface=session_detail&status=OPEN&cursor=c1",
      { cache: "no-store" }
    );
  });

  it("fails a list whose body breaks the contract instead of reading it as no comments", async () => {
    const api = client({
      capabilities: FULL_CAPABILITIES,
      threads: "none",
      nextCursor: null,
    });

    await expect(
      createHttpCommentsDataSource(api).list(ARTIFACT_ID)
    ).rejects.toBeInstanceOf(CommentsResponseInvalidError);
  });

  it("validates a write's thread and a delete's acknowledgement", async () => {
    const source = createHttpCommentsDataSource(client({ id: "thread-1" }));

    await expect(source.resolve("thread-1")).rejects.toBeInstanceOf(
      CommentsResponseInvalidError
    );
    await expect(source.delete("comment-1")).rejects.toBeInstanceOf(
      CommentsResponseInvalidError
    );
    await expect(
      createHttpCommentsDataSource(client({ deleted: true })).delete(
        "comment-1"
      )
    ).resolves.toBeUndefined();
  });

  it("puts and deletes a reaction on its emoji's encoded route, reading the thread back", async () => {
    const thread = makeThread({ id: "thread-1" });
    const api = client(thread);
    const source = createHttpCommentsDataSource(api);

    await expect(
      source.react("comment-1", CommentReactionEmoji.ThumbsUp)
    ).resolves.toEqual(thread);
    await expect(
      source.unreact("comment-1", CommentReactionEmoji.ThumbsUp)
    ).resolves.toEqual(thread);

    const path = `/comments/comment-1/reactions/${encodeURIComponent(CommentReactionEmoji.ThumbsUp)}`;
    expect(api.put).toHaveBeenCalledWith(path, {});
    expect(api.delete).toHaveBeenCalledWith(path);
  });

  it("starts an upload with the file's name, type and size, and fails one with no signed URL", async () => {
    const api = client({ attachmentId: "att-1", uploadUrl: "https://s3/1" });
    const file = { mimeType: "application/pdf", name: "a.pdf", size: 5 };

    await expect(
      createHttpCommentsDataSource(api).startAttachmentUpload("comment-1", file)
    ).resolves.toEqual({ attachmentId: "att-1", uploadUrl: "https://s3/1" });
    expect(api.post).toHaveBeenCalledWith(
      "/comments/comment-1/attachments",
      file
    );

    await expect(
      createHttpCommentsDataSource(
        client({ attachmentId: "att-1" })
      ).startAttachmentUpload("comment-1", file)
    ).rejects.toBeInstanceOf(CommentsResponseInvalidError);
  });

  it("confirms an upload and reads a file's signed URL from its JSON answer", async () => {
    const thread = makeThread({ id: "thread-1" });
    const api = client(thread);
    await expect(
      createHttpCommentsDataSource(api).completeAttachmentUpload("att-1")
    ).resolves.toEqual(thread);
    expect(api.post).toHaveBeenCalledWith(
      "/comments/attachments/att-1/complete",
      {}
    );

    const download = client({ downloadUrl: "https://signed/a.pdf" });
    await expect(
      createHttpCommentsDataSource(download).attachmentDownloadUrl("att-1")
    ).resolves.toBe("https://signed/a.pdf");
    expect(download.get).toHaveBeenCalledWith("/comments/attachments/att-1", {
      cache: "no-store",
    });
    await expect(
      createHttpCommentsDataSource(client({})).attachmentDownloadUrl("att-1")
    ).rejects.toBeInstanceOf(CommentsResponseInvalidError);
  });

  it("resolves image previews in batches the resolve route accepts, reading a skip reason this build predates as not found", async () => {
    const ids = Array.from(
      { length: MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE + 1 },
      (_, index) => `att-${index}`
    );
    const image = {
      attachmentId: "att-0",
      url: "https://signed/a.png",
      filename: "a.png",
      mimeType: "image/png",
      sizeBytes: 3,
      expiresAt: "2026-12-07T12:00:00.000Z",
    };
    const api = client({
      images: [image],
      skipped: [
        { attachmentId: "att-1", reason: "a reason this build predates" },
      ],
    });

    await expect(
      createHttpCommentsDataSource(api).resolveAttachmentImages(
        ARTIFACT_ID,
        ids
      )
    ).resolves.toEqual({
      images: [image, image],
      skipped: [
        {
          attachmentId: "att-1",
          reason: InlineImageResolveSkipReason.NotFound,
        },
        {
          attachmentId: "att-1",
          reason: InlineImageResolveSkipReason.NotFound,
        },
      ],
    });
    expect(api.post.mock.calls).toEqual([
      [
        `/artifacts/${ARTIFACT_ID}/comments/attachments/resolve`,
        { attachmentIds: ids.slice(0, MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE) },
      ],
      [
        `/artifacts/${ARTIFACT_ID}/comments/attachments/resolve`,
        { attachmentIds: ids.slice(MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE) },
      ],
    ]);
    await expect(
      createHttpCommentsDataSource(client({})).resolveAttachmentImages(
        ARTIFACT_ID,
        ["att-0"]
      )
    ).rejects.toBeInstanceOf(CommentsResponseInvalidError);
  });

  it("removes a file on its attachment route, reading the thread back", async () => {
    const thread = makeThread({ id: "thread-1" });
    const api = client(thread);

    await expect(
      createHttpCommentsDataSource(api).removeAttachment("att-1")
    ).resolves.toEqual(thread);
    expect(api.delete).toHaveBeenCalledWith("/comments/attachments/att-1");
  });
});

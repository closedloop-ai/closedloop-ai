import {
  IMAGE_MIME_TYPES,
  InlineImageResolveSkipReason,
} from "@repo/api/src/types/attachment";
import {
  CapabilityGrant,
  COMMENT_SOURCE_POLICIES,
  CommentCapability,
  CommentPolicyKey,
} from "@repo/api/src/types/comment-capabilities";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { BUCKET } = vi.hoisted(() => ({
  BUCKET: "comment-draft-attachments-test-bucket",
}));

const aws = vi.hoisted(() => ({
  getSignedUploadUrl: vi.fn((key: string) =>
    Promise.resolve(`https://upload.test/${key}`)
  ),
  getSignedDownloadUrl: vi.fn((key: string) =>
    Promise.resolve(`https://inline.test/${key}`)
  ),
  headAttachmentObject: vi.fn(
    (): Promise<{ byteSize?: number } | null> =>
      Promise.resolve({ byteSize: 12 })
  ),
  deleteObjects: vi.fn(
    (_keys: string[], _bucket?: string): Promise<void> => Promise.resolve()
  ),
}));

vi.mock("@repo/aws", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/aws")>()),
  ...aws,
}));

vi.mock("@repo/aws/keys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/aws/keys")>();
  return {
    ...actual,
    keys: () => ({ ...actual.keys(), FILE_ATTACHMENTS_BUCKET: BUCKET }),
  };
});

vi.mock("@/app/search/search-index-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/app/search/search-index-service")>();
  return {
    ...actual,
    searchIndexService: {
      ...actual.searchIndexService,
      indexAfterCommit: vi.fn(),
      removeAfterCommit: vi.fn(),
    },
  };
});

import {
  type CommentTestOrg,
  commentTraceAnchor,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { commentsService } from "@/app/comments/service";
import {
  ATTACHMENT_UPLOAD_LIMIT_BUCKET,
  ATTACHMENT_UPLOAD_LIMIT_MAX_REQUESTS,
} from "@/app/documents/attachment-upload-rate-limit";
import {
  type CommentSourcePolicies,
  type CommentViewer,
  createCommentLiveState,
} from "./comment-capabilities";
import {
  completeDraftUpload,
  createDraftUpload,
  resolveCommentAttachments,
} from "./comment-draft-attachment-commands";
import {
  COMMENT_DRAFT_ATTACHMENT_TTL_MS,
  sweepExpiredCommentDraftAttachments,
} from "./comment-draft-attachment-sweep";
import { presentCommentThreadDto } from "./comment-read";
import type { CommentTarget } from "./comment-target";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const tracker = createCommittedTestOrganizationTracker();
const [PNG] = IMAGE_MIME_TYPES;
const REQUEST = { name: "shot.png", mimeType: PNG, size: 12 } as const;
const INLINE_URL = /^https:\/\/inline\.test\//;

const SESSION_WRITE_DENIED_POLICIES: CommentSourcePolicies = {
  ...COMMENT_SOURCE_POLICIES,
  [CommentPolicyKey.NativeSession]: {
    ...COMMENT_SOURCE_POLICIES[CommentPolicyKey.NativeSession],
    capabilities: {
      ...COMMENT_SOURCE_POLICIES[CommentPolicyKey.NativeSession].capabilities,
      [CommentCapability.CreateThread]: CapabilityGrant.None,
      [CommentCapability.Reply]: CapabilityGrant.None,
    },
  },
};

function unwrap<T>(
  result: { ok: true; value: T } | { ok: false; error: unknown }
): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

describeIfDb("comment service: attachment drafts", () => {
  let org: CommentTestOrg;
  let row = 0;

  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await clearUploadBudget();
    await tracker.cleanup();
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    await clearUploadBudget();
  });

  function clearUploadBudget() {
    return withDb((db) =>
      db.oAuthRateLimit.deleteMany({
        where: {
          bucket: ATTACHMENT_UPLOAD_LIMIT_BUCKET,
          subject: `${org.organizationId}:${org.session.artifactId}`,
        },
      })
    );
  }

  function present(viewer: CommentViewer, target: CommentTarget) {
    return presentCommentThreadDto({
      viewer,
      target,
      liveState: createCommentLiveState(viewer),
    });
  }

  function startDraft(
    viewer: CommentViewer = org.author,
    policies: CommentSourcePolicies = COMMENT_SOURCE_POLICIES
  ) {
    return createDraftUpload({
      viewer,
      target: org.session,
      request: REQUEST,
      policies,
    });
  }

  async function completedDraft(
    viewer: CommentViewer = org.author
  ): Promise<string> {
    const { attachmentId } = unwrap(await startDraft(viewer));
    unwrap(
      await completeDraftUpload({
        viewer,
        target: org.session,
        attachmentId,
        policies: COMMENT_SOURCE_POLICIES,
      })
    );
    return attachmentId;
  }

  async function openThread(attachmentIds?: string[]) {
    row += 1;
    return await commentsService.createThread({
      viewer: org.author,
      target: org.session,
      anchor: commentTraceAnchor(row),
      body: `root ${row}`,
      clientId: null,
      attachmentIds,
      present: present(org.author, org.session),
    });
  }

  function replyTo(threadId: string, attachmentIds?: string[]) {
    return commentsService.reply({
      viewer: org.author,
      target: org.session,
      thread: { threadId },
      body: "reply",
      clientId: null,
      attachmentIds,
      present: present(org.author, org.session),
    });
  }

  function draftRow(id: string) {
    return withDb((db) =>
      db.commentAttachment.findUnique({
        where: { id },
        select: {
          commentId: true,
          artifactId: true,
          draftOwnerId: true,
          key: true,
          uploadedAt: true,
        },
      })
    );
  }

  function seedDraft(input: {
    artifactId: string;
    ownerId: string;
    createdAt?: Date;
    uploaded?: boolean;
    mimeType?: string;
  }) {
    return withDb((db) =>
      db.commentAttachment.create({
        data: {
          artifactId: input.artifactId,
          draftOwnerId: input.ownerId,
          name: REQUEST.name,
          mimeType: input.mimeType ?? REQUEST.mimeType,
          size: REQUEST.size,
          bucket: BUCKET,
          key: `seeded-${crypto.randomUUID()}`,
          uploadedAt: input.uploaded === false ? null : new Date(),
          ...(input.createdAt ? { createdAt: input.createdAt } : {}),
        },
        select: { id: true, key: true },
      })
    );
  }

  it("writes a draft on the artifact for its uploader, keyed with no comment, and signs a typed PUT", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T12:00:00.000Z"));
    const upload = unwrap(await startDraft());

    const key = `comment-attachments/${org.organizationId}/drafts/${upload.attachmentId}`;
    expect(upload.uploadUrl).toBe(`https://upload.test/${key}`);
    expect(upload.expiresAt).toBe("2026-11-29T12:15:00.000Z");
    expect(aws.getSignedUploadUrl).toHaveBeenCalledWith(
      key,
      REQUEST.mimeType,
      900,
      BUCKET,
      REQUEST.size,
      { bindContentType: true }
    );
    await expect(draftRow(upload.attachmentId)).resolves.toEqual({
      commentId: null,
      artifactId: org.session.artifactId,
      draftOwnerId: org.author.userId,
      key,
      uploadedAt: null,
    });
  });

  it("refuses a draft where the viewer may not write a comment, signing and writing nothing", async () => {
    const refused = await startDraft(org.author, SESSION_WRITE_DENIED_POLICIES);

    expect(refused).toEqual({
      ok: false,
      error: CommentErrorCode.CapabilityDenied,
    });
    expect(aws.getSignedUploadUrl).not.toHaveBeenCalled();
  });

  it("spends the artifact's upload budget", async () => {
    for (let used = 0; used < ATTACHMENT_UPLOAD_LIMIT_MAX_REQUESTS; used += 1) {
      unwrap(await startDraft());
    }

    const limited = await startDraft();

    expect(limited.ok).toBe(false);
    expect(aws.getSignedUploadUrl).toHaveBeenCalledTimes(
      ATTACHMENT_UPLOAD_LIMIT_MAX_REQUESTS
    );
  });

  it("completes a draft only once its object exists, and only for its uploader", async () => {
    const { attachmentId } = unwrap(await startDraft());
    const input = {
      target: org.session,
      attachmentId,
      policies: COMMENT_SOURCE_POLICIES,
    };

    aws.headAttachmentObject.mockResolvedValueOnce(null);
    const missing = await completeDraftUpload({ ...input, viewer: org.author });
    const foreign = await completeDraftUpload({ ...input, viewer: org.other });
    const completed = await completeDraftUpload({
      ...input,
      viewer: org.author,
    });

    expect(missing).toEqual({ ok: false, error: CommentErrorCode.NotFound });
    expect(foreign).toEqual({ ok: false, error: CommentErrorCode.NotFound });
    expect(completed).toEqual({ ok: true, value: { attachmentId } });
    expect((await draftRow(attachmentId))?.uploadedAt).toBeInstanceOf(Date);
  });

  it("binds completed drafts to a new thread's root comment, inline rather than listed as files", async () => {
    const attachmentId = await completedDraft();

    const thread = unwrap(await openThread([attachmentId]));

    expect((await draftRow(attachmentId))?.commentId).toBe(
      thread.comments[0]?.id
    );
    expect(thread.comments[0]?.attachments ?? []).toEqual([]);
  });

  function editRoot(rootId: string, attachmentIds?: string[]) {
    return commentsService.editComment({
      viewer: org.author,
      target: org.session,
      commentId: rootId,
      body: "edited",
      attachmentIds,
      present: present(org.author, org.session),
    });
  }

  it("keeps the inline images an edit names, binds its new drafts, and removes the rest with their objects", async () => {
    const kept = await completedDraft();
    const dropped = await completedDraft();
    const thread = unwrap(await openThread([kept, dropped]));
    const rootId = thread.comments[0]?.id as string;
    const droppedKey = (await draftRow(dropped))?.key;
    const added = await completedDraft();

    unwrap(await editRoot(rootId, [kept, added]));

    expect((await draftRow(kept))?.commentId).toBe(rootId);
    expect((await draftRow(added))?.commentId).toBe(rootId);
    await expect(draftRow(dropped)).resolves.toBeNull();
    expect(aws.deleteObjects).toHaveBeenCalledWith([droppedKey], BUCKET);
  });

  it("keeps a comment's inline images on an edit that names no attachment ids, and drops them all on an empty list", async () => {
    const image = await completedDraft();
    const thread = unwrap(await openThread([image]));
    const rootId = thread.comments[0]?.id as string;

    unwrap(await editRoot(rootId));
    expect((await draftRow(image))?.commentId).toBe(rootId);

    unwrap(await editRoot(rootId, []));
    await expect(draftRow(image)).resolves.toBeNull();
  });

  it("binds a draft to a reply and to an edited comment", async () => {
    const thread = unwrap(await openThread());
    const forReply = await completedDraft();
    const forEdit = await completedDraft();

    const replied = unwrap(await replyTo(thread.id, [forReply]));
    const rootId = thread.comments[0]?.id as string;
    unwrap(
      await commentsService.editComment({
        viewer: org.author,
        target: org.session,
        commentId: rootId,
        body: "edited",
        attachmentIds: [forEdit],
        present: present(org.author, org.session),
      })
    );

    const replyId = replied.comments.at(-1)?.id;
    expect((await draftRow(forReply))?.commentId).toBe(replyId);
    expect((await draftRow(forEdit))?.commentId).toBe(rootId);
  });

  it.each([
    [
      "another user's draft",
      () => completedDraftOf(org.other.userId, org.session.artifactId),
    ],
    [
      "a draft on another artifact",
      () => completedDraftOf(org.author.userId, org.branch.artifactId),
    ],
    [
      "a draft whose upload is unconfirmed",
      async () =>
        (
          await seedDraft({
            artifactId: org.session.artifactId,
            ownerId: org.author.userId,
            uploaded: false,
          })
        ).id,
    ],
    ["an id that is no attachment", () => Promise.resolve(crypto.randomUUID())],
  ])("refuses a reply naming %s and writes no reply", async (_label, idOf) => {
    const thread = unwrap(await openThread());
    const bindable = await completedDraft();
    const refusedId = await idOf();

    const refused = await replyTo(thread.id, [bindable, refusedId]);

    expect(refused).toEqual({
      ok: false,
      error: CommentErrorCode.AttachmentNotBindable,
    });
    const comments = await withDb((db) =>
      db.comment.count({ where: { threadId: thread.id } })
    );
    expect(comments).toBe(1);
    expect((await draftRow(bindable))?.commentId).toBeNull();
  });

  it("answers overlapping retries of one create and one reply with the same comment, never a bind conflict", async () => {
    row += 1;
    const threadClientId = crypto.randomUUID();
    const rootImage = await completedDraft();
    const create = () =>
      commentsService.createThread({
        viewer: org.author,
        target: org.session,
        anchor: commentTraceAnchor(row),
        body: "root",
        clientId: threadClientId,
        attachmentIds: [rootImage],
        present: present(org.author, org.session),
      });

    const threads = (await Promise.all([create(), create()])).map(unwrap);

    expect(threads[1]?.id).toBe(threads[0]?.id);
    const threadId = threads[0]?.id as string;
    const replyClientId = crypto.randomUUID();
    const replyImage = await completedDraft();
    const send = () =>
      commentsService.reply({
        viewer: org.author,
        target: org.session,
        thread: { threadId },
        body: "reply",
        clientId: replyClientId,
        attachmentIds: [replyImage],
        present: present(org.author, org.session),
      });

    const replies = (await Promise.all([send(), send()])).map(unwrap);

    expect(replies[1]?.comments.length).toBe(replies[0]?.comments.length);
    const comments = await withDb((db) =>
      db.comment.count({ where: { threadId } })
    );
    expect(comments).toBe(2);
  });

  it("refuses a draft already bound to another comment", async () => {
    const attachmentId = await completedDraft();
    unwrap(await openThread([attachmentId]));

    const second = await openThread([attachmentId]);

    expect(second).toEqual({
      ok: false,
      error: CommentErrorCode.AttachmentNotBindable,
    });
  });

  it("writes a reply sent without attachment ids as before, leaving drafts unbound", async () => {
    const thread = unwrap(await openThread());
    const draft = await completedDraft();

    const replied = unwrap(await replyTo(thread.id));

    expect(replied.comments).toHaveLength(2);
    expect((await draftRow(draft))?.commentId).toBeNull();
  });

  it("resolves bound images and the viewer's own drafts on the artifact, inline, and skips the rest", async () => {
    const bound = await completedDraft();
    unwrap(await openThread([bound]));
    const own = await completedDraft();
    const foreign = await completedDraftOf(
      org.other.userId,
      org.session.artifactId
    );
    const elsewhere = await completedDraftOf(
      org.author.userId,
      org.branch.artifactId
    );
    const pending = (
      await seedDraft({
        artifactId: org.session.artifactId,
        ownerId: org.author.userId,
        uploaded: false,
      })
    ).id;
    const notImage = (
      await seedDraft({
        artifactId: org.session.artifactId,
        ownerId: org.author.userId,
        mimeType: "text/plain",
      })
    ).id;

    const resolved = await resolveCommentAttachments({
      viewer: org.author,
      target: org.session,
      attachmentIds: [bound, own, foreign, elsewhere, pending, notImage, own],
    });

    expect(resolved?.images.map((image) => image.attachmentId)).toEqual([
      bound,
      own,
    ]);
    expect(resolved?.images[0]).toMatchObject({
      url: expect.stringMatching(INLINE_URL),
      filename: REQUEST.name,
      mimeType: REQUEST.mimeType,
      sizeBytes: REQUEST.size,
    });
    expect(resolved?.skipped).toEqual([
      { attachmentId: foreign, reason: InlineImageResolveSkipReason.NotFound },
      {
        attachmentId: elsewhere,
        reason: InlineImageResolveSkipReason.NotFound,
      },
      { attachmentId: pending, reason: InlineImageResolveSkipReason.NotFound },
      { attachmentId: notImage, reason: InlineImageResolveSkipReason.NotImage },
    ]);
  });

  it("resolves nothing for a viewer in another org", async () => {
    const own = await completedDraft();

    const resolved = await resolveCommentAttachments({
      viewer: { ...org.author, organizationId: crypto.randomUUID() },
      target: { ...org.session, organizationId: crypto.randomUUID() },
      attachmentIds: [own],
    });

    expect(resolved?.images).toEqual([]);
  });

  it("sweeps unbound drafts older than the TTL and their objects, keeping one exactly at it", async () => {
    const now = new Date();
    const cutoff = new Date(now.getTime() - COMMENT_DRAFT_ATTACHMENT_TTL_MS);
    const expired = await seedDraft({
      artifactId: org.session.artifactId,
      ownerId: org.author.userId,
      createdAt: new Date(cutoff.getTime() - 1),
    });
    const atCutoff = await seedDraft({
      artifactId: org.session.artifactId,
      ownerId: org.author.userId,
      createdAt: cutoff,
    });
    const boundOld = await seedDraft({
      artifactId: org.session.artifactId,
      ownerId: org.author.userId,
      createdAt: new Date(cutoff.getTime() - 1),
    });
    const thread = unwrap(await openThread([boundOld.id]));

    const result = await sweepExpiredCommentDraftAttachments(now);

    expect(result.cutoff).toBe(cutoff.toISOString());
    await expect(draftRow(expired.id)).resolves.toBeNull();
    await expect(draftRow(atCutoff.id)).resolves.not.toBeNull();
    expect((await draftRow(boundOld.id))?.commentId).toBe(
      thread.comments[0]?.id
    );
    const deletedKeys = aws.deleteObjects.mock.calls.flatMap(([keys]) => keys);
    expect(deletedKeys).toContain(expired.key);
    expect(deletedKeys).not.toContain(atCutoff.key);
    expect(deletedKeys).not.toContain(boundOld.key);
  });

  async function completedDraftOf(
    ownerId: string,
    artifactId: string
  ): Promise<string> {
    return (await seedDraft({ artifactId, ownerId })).id;
  }
});

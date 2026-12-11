import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CommentSurface,
  CommentTargetType,
  ThreadSource,
} from "@repo/api/src/types/comment";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { Result } from "@repo/api/src/types/result";
import { describe, expect, it, vi } from "vitest";

const databaseMocks = vi.hoisted(() => ({ withDb: vi.fn() }));

vi.mock("@repo/database", () => ({
  withDb: databaseMocks.withDb,
  Prisma: { JsonNull: Symbol("JsonNull") },
}));

import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";
import {
  CommentArtifactType,
  commentArtifactTypeFor,
  commentPolicyKeyFor,
  commentTargetTypeFor,
  defaultCommentSurface,
  isSurfaceOnArtifactType,
  nativeCommentPolicyKey,
  resolveCommentTarget,
  resolveThreadCommentTarget,
} from "./comment-target";
import { buildTraceCommentMetadata } from "./trace-comment-metadata";

describe("document comment targets (PLN-2187 T-1.3)", () => {
  it("maps a document to its target type and default surface", () => {
    expect(commentTargetTypeFor(CommentArtifactType.Document)).toBe(
      CommentTargetType.Document
    );
    expect(defaultCommentSurface(CommentArtifactType.Document)).toBe(
      CommentSurface.DocumentDetail
    );
  });

  it("maps every target type back to the artifact type it came from", () => {
    for (const artifactType of Object.values(CommentArtifactType)) {
      expect(commentArtifactTypeFor(commentTargetTypeFor(artifactType))).toBe(
        artifactType
      );
    }
    for (const targetType of Object.values(CommentTargetType)) {
      expect(commentTargetTypeFor(commentArtifactTypeFor(targetType))).toBe(
        targetType
      );
    }
  });

  it("places every surface on exactly one artifact type", () => {
    for (const surface of Object.values(CommentSurface)) {
      const owners = Object.values(CommentArtifactType).filter((artifactType) =>
        isSurfaceOnArtifactType(surface, artifactType)
      );
      expect(owners).toHaveLength(1);
    }
  });

  it("gives native, synced Liveblocks and imported GitHub issue document threads one policy", () => {
    expect(
      commentPolicyKeyFor(
        CommentArtifactType.Document,
        ThreadSource.Native,
        undefined
      )
    ).toBe(CommentPolicyKey.NativeDocument);
    expect(
      commentPolicyKeyFor(
        CommentArtifactType.Document,
        ThreadSource.Liveblocks,
        undefined
      )
    ).toBe(CommentPolicyKey.NativeDocument);
    expect(
      commentPolicyKeyFor(
        CommentArtifactType.Document,
        ThreadSource.Github,
        undefined
      )
    ).toBe(CommentPolicyKey.NativeDocument);
  });

  it("runs a document timeline thread under its own policy (PLN-2250 T-1.3)", () => {
    expect(
      commentPolicyKeyFor(
        CommentArtifactType.Document,
        ThreadSource.Native,
        CommentSurface.DocumentTimeline
      )
    ).toBe(CommentPolicyKey.NativeDocumentTimeline);
    expect(
      nativeCommentPolicyKey(
        CommentArtifactType.Document,
        CommentSurface.DocumentTimeline
      )
    ).toBe(CommentPolicyKey.NativeDocumentTimeline);
  });

  it("keeps the document detail surface on the document policy (PLN-2250 T-1.3)", () => {
    expect(
      commentPolicyKeyFor(
        CommentArtifactType.Document,
        ThreadSource.Native,
        CommentSurface.DocumentDetail
      )
    ).toBe(CommentPolicyKey.NativeDocument);
    expect(
      nativeCommentPolicyKey(
        CommentArtifactType.Document,
        CommentSurface.DocumentDetail
      )
    ).toBe(CommentPolicyKey.NativeDocument);
  });

  it("places the document timeline surface on documents (PLN-2250 T-1.3)", () => {
    expect(
      isSurfaceOnArtifactType(
        CommentSurface.DocumentTimeline,
        CommentArtifactType.Document
      )
    ).toBe(true);
  });

  it("lands each surface only on its own artifact type", () => {
    expect(
      isSurfaceOnArtifactType(
        CommentSurface.DocumentDetail,
        CommentArtifactType.Document
      )
    ).toBe(true);
    expect(
      isSurfaceOnArtifactType(
        CommentSurface.DocumentDetail,
        CommentArtifactType.Branch
      )
    ).toBe(false);
    expect(
      isSurfaceOnArtifactType(
        CommentSurface.BranchDetail,
        CommentArtifactType.Document
      )
    ).toBe(false);
    expect(
      isSurfaceOnArtifactType(
        CommentSurface.BranchTimeline,
        CommentArtifactType.Branch
      )
    ).toBe(true);
    expect(
      isSurfaceOnArtifactType(
        CommentSurface.SessionDetail,
        CommentArtifactType.Branch
      )
    ).toBe(false);
  });

  it("resolves a document, whose writes the unified requests gate (T-2.6)", async () => {
    databaseMocks.withDb.mockImplementation((run) =>
      run({
        artifact: {
          findFirst: () =>
            Promise.resolve({ id: "doc-1", type: ArtifactType.Document }),
        },
      })
    );

    await expect(
      resolveCommentTarget({ organizationId: "org-1", artifactId: "doc-1" })
    ).resolves.toEqual(
      Result.ok({
        organizationId: "org-1",
        artifactId: "doc-1",
        artifactType: CommentArtifactType.Document,
      })
    );
  });

  it("resolves a target only through the source-visibility predicate, so a revoked GitHub issue's thread ids stop reading", async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    databaseMocks.withDb.mockImplementation((run) =>
      run({
        commentThread: {
          findFirst: () =>
            Promise.resolve({
              artifactId: "doc-1",
              source: ThreadSource.Github,
              metadata: null,
            }),
        },
        artifact: { findFirst },
      })
    );

    const located = await resolveThreadCommentTarget({
      organizationId: "org-1",
      threadId: "thread-1",
    });

    expect(located).toEqual(Result.err(CommentErrorCode.NotFound));
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "doc-1",
          organizationId: "org-1",
          AND: [sourceVisibleArtifactWhere("org-1")],
        },
      })
    );
  });

  it("carries a located thread's stored surface on its target (PLN-2250 T-1.3)", async () => {
    databaseMocks.withDb.mockImplementation((run) =>
      run({
        commentThread: {
          findFirst: () =>
            Promise.resolve({
              artifactId: "doc-1",
              source: ThreadSource.Native,
              metadata: buildTraceCommentMetadata({
                artifactId: "doc-1",
                target: { type: CommentTargetType.Document, id: "doc-1" },
                surface: CommentSurface.DocumentTimeline,
              }),
            }),
        },
        artifact: {
          findFirst: () =>
            Promise.resolve({ id: "doc-1", type: ArtifactType.Document }),
        },
      })
    );

    const located = await resolveThreadCommentTarget({
      organizationId: "org-1",
      threadId: "thread-1",
    });

    expect(located).toEqual(
      Result.ok({
        target: {
          organizationId: "org-1",
          artifactId: "doc-1",
          artifactType: CommentArtifactType.Document,
          surface: CommentSurface.DocumentTimeline,
        },
        source: ThreadSource.Native,
      })
    );
  });
});

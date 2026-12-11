import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CommentSurface,
  CommentTargetType,
  ThreadSource,
} from "@repo/api/src/types/comment";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { Result } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";
import { storedThreadSurface } from "./stored-thread-surface";

export const CommentArtifactType = {
  Session: ArtifactType.Session,
  Branch: ArtifactType.Branch,
  Document: ArtifactType.Document,
} as const;
export type CommentArtifactType =
  (typeof CommentArtifactType)[keyof typeof CommentArtifactType];

export type CommentTarget = {
  organizationId: string;
  artifactId: string;
  artifactType: CommentArtifactType;
  surface?: CommentSurface;
};

export function commentPolicyKeyFor(
  artifactType: CommentArtifactType,
  source: ThreadSource,
  surface: CommentSurface | undefined
): CommentPolicyKey | null {
  if (source === ThreadSource.Native) {
    return nativeCommentPolicyKey(artifactType, surface);
  }
  const keys: Partial<Record<ThreadSource, CommentPolicyKey>> =
    COMMENT_ARTIFACT_TYPES[artifactType].policyKeys;
  return keys[source] ?? null;
}

export function nativeCommentPolicyKey(
  artifactType: CommentArtifactType,
  surface: CommentSurface | undefined
): CommentPolicyKey {
  return (
    surfacePolicyKey(artifactType, surface) ??
    COMMENT_ARTIFACT_TYPES[artifactType].policyKeys[ThreadSource.Native]
  );
}

export function commentTargetTypeFor(
  artifactType: CommentArtifactType
): CommentTargetType {
  return COMMENT_ARTIFACT_TYPES[artifactType].targetType;
}

export function commentArtifactTypeFor(
  targetType: CommentTargetType
): CommentArtifactType {
  const artifactType = ARTIFACT_TYPE_BY_TARGET_TYPE.get(targetType);
  if (!artifactType) {
    throw new Error(`No comment artifact type carries target ${targetType}`);
  }
  return artifactType;
}

export function commentThreadSources(
  artifactType: CommentArtifactType
): readonly ThreadSource[] {
  return COMMENT_ARTIFACT_TYPES[artifactType].threadSources;
}

export function defaultCommentSurface(
  artifactType: CommentArtifactType
): CommentSurface {
  return COMMENT_ARTIFACT_TYPES[artifactType].surfaces[0];
}

export function isSurfaceOnArtifactType(
  surface: CommentSurface,
  artifactType: CommentArtifactType
): boolean {
  const surfaces: readonly CommentSurface[] =
    COMMENT_ARTIFACT_TYPES[artifactType].surfaces;
  return surfaces.includes(surface);
}

export async function resolveCommentTarget(input: {
  organizationId: string;
  artifactId: string;
}): Promise<Result<CommentTarget, CommentErrorCode>> {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: {
        id: input.artifactId,
        organizationId: input.organizationId,
        AND: [sourceVisibleArtifactWhere(input.organizationId)],
      },
      select: { id: true, type: true },
    })
  );
  if (!artifact) {
    return Result.err(CommentErrorCode.NotFound);
  }
  const artifactType = toCommentArtifactType(artifact.type);
  if (!artifactType) {
    return Result.err(CommentErrorCode.ArtifactTypeNotSupported);
  }
  return Result.ok({
    organizationId: input.organizationId,
    artifactId: artifact.id,
    artifactType,
  });
}

export type SourcedCommentTarget = {
  target: CommentTarget;
  source: ThreadSource;
};

export async function resolveThreadCommentTarget(input: {
  organizationId: string;
  threadId: string;
}): Promise<Result<SourcedCommentTarget, CommentErrorCode>> {
  const thread = await withDb((db) =>
    db.commentThread.findFirst({
      where: { id: input.threadId, organizationId: input.organizationId },
      select: { artifactId: true, source: true, metadata: true },
    })
  );
  return withSource(input.organizationId, thread);
}

export async function resolveCommentIdTarget(input: {
  organizationId: string;
  commentId: string;
}): Promise<Result<SourcedCommentTarget, CommentErrorCode>> {
  const comment = await withDb((db) =>
    db.comment.findFirst({
      where: {
        id: input.commentId,
        deletedAt: null,
        thread: { organizationId: input.organizationId },
      },
      select: {
        thread: { select: { artifactId: true, source: true, metadata: true } },
      },
    })
  );
  return withSource(input.organizationId, comment?.thread ?? null);
}

async function withSource(
  organizationId: string,
  thread: { artifactId: string; source: ThreadSource; metadata: unknown } | null
): Promise<Result<SourcedCommentTarget, CommentErrorCode>> {
  if (!thread) {
    return Result.err(CommentErrorCode.NotFound);
  }
  const target = await resolveCommentTarget({
    organizationId,
    artifactId: thread.artifactId,
  });
  if (!target.ok) {
    return target;
  }
  const surface = storedThreadSurface(thread);
  return Result.ok({
    target: surface ? { ...target.value, surface } : target.value,
    source: thread.source,
  });
}

function toCommentArtifactType(type: string): CommentArtifactType | null {
  return COMMENT_ARTIFACT_TYPE_VALUES.get(type) ?? null;
}

type CommentArtifactTypeEntry = {
  targetType: CommentTargetType;
  surfaces: readonly [CommentSurface, ...CommentSurface[]];
  threadSources: readonly [ThreadSource, ...ThreadSource[]];
  policyKeys: { [ThreadSource.Native]: CommentPolicyKey } & Partial<
    Record<ThreadSource, CommentPolicyKey>
  >;
  surfacePolicyKeys?: Partial<Record<CommentSurface, CommentPolicyKey>>;
};

const COMMENT_ARTIFACT_TYPES = {
  [CommentArtifactType.Session]: {
    targetType: CommentTargetType.Session,
    surfaces: [CommentSurface.SessionDetail],
    threadSources: [ThreadSource.Native],
    policyKeys: { [ThreadSource.Native]: CommentPolicyKey.NativeSession },
  },
  [CommentArtifactType.Branch]: {
    targetType: CommentTargetType.Branch,
    surfaces: [CommentSurface.BranchDetail, CommentSurface.BranchTimeline],
    threadSources: [ThreadSource.Native],
    policyKeys: {
      [ThreadSource.Native]: CommentPolicyKey.NativeBranch,
      [ThreadSource.Github]: CommentPolicyKey.GithubBranch,
    },
  },
  [CommentArtifactType.Document]: {
    targetType: CommentTargetType.Document,
    surfaces: [CommentSurface.DocumentDetail, CommentSurface.DocumentTimeline],
    threadSources: [
      ThreadSource.Native,
      ThreadSource.Liveblocks,
      ThreadSource.Github,
    ],
    policyKeys: {
      [ThreadSource.Native]: CommentPolicyKey.NativeDocument,
      [ThreadSource.Liveblocks]: CommentPolicyKey.NativeDocument,
      [ThreadSource.Github]: CommentPolicyKey.NativeDocument,
    },
    surfacePolicyKeys: {
      [CommentSurface.DocumentTimeline]:
        CommentPolicyKey.NativeDocumentTimeline,
    },
  },
} as const satisfies Record<CommentArtifactType, CommentArtifactTypeEntry>;

function surfacePolicyKey(
  artifactType: CommentArtifactType,
  surface: CommentSurface | undefined
): CommentPolicyKey | null {
  const entry: CommentArtifactTypeEntry = COMMENT_ARTIFACT_TYPES[artifactType];
  return surface ? (entry.surfacePolicyKeys?.[surface] ?? null) : null;
}

const COMMENT_ARTIFACT_TYPE_VALUES: ReadonlyMap<string, CommentArtifactType> =
  new Map(
    Object.values(CommentArtifactType).map((artifactType) => [
      artifactType,
      artifactType,
    ])
  );

const ARTIFACT_TYPE_BY_TARGET_TYPE: ReadonlyMap<
  CommentTargetType,
  CommentArtifactType
> = new Map(
  Object.values(CommentArtifactType).map((artifactType) => [
    COMMENT_ARTIFACT_TYPES[artifactType].targetType,
    artifactType,
  ])
);

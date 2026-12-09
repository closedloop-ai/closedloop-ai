import {
  CommentSurface,
  CommentTargetType,
  ThreadSource,
  type ThreadStatus,
} from "@repo/api/src/types/comment";
import {
  type CollectionCapabilities,
  CommentPolicyKey,
} from "@repo/api/src/types/comment-capabilities";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import type {
  ArtifactCommentsResponse,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import { Result } from "@repo/api/src/types/result";
import { type TransactionClient, withDb } from "@repo/database";
import { withBranchProductReadSnapshot } from "@/app/branches/branch-product-read-snapshot";
import { branchHasCloudEligibility } from "@/app/branches/branch-stored-gate-sql";
import { isUuid } from "@/lib/is-uuid";
import {
  decodeTimeIdCursor,
  encodeTimeIdCursor,
  type TimeIdCursor,
} from "@/lib/time-id-cursor";
import {
  type CommentLiveState,
  type CommentViewer,
  collectionCapabilities,
  createCommentLiveState,
} from "./comment-capabilities";
import type { CommentPresenter } from "./comment-command-lookup";
import { mapCommentThreadDto } from "./comment-dto-mapper";
import {
  CommentArtifactType,
  type CommentTarget,
  commentThreadSources,
  nativeCommentPolicyKey,
  resolveCommentTarget,
  resolveThreadCommentTarget,
} from "./comment-target";
import {
  type CommentThreadRow,
  findArtifactThreadRow,
  findArtifactThreadRows,
  loadCommentAuthors,
} from "./comment-thread-rows";
import {
  findArtifactGitHubThreadRow,
  findArtifactGitHubThreadRows,
  type GitHubThreadRow,
  mapGitHubThreadDtos,
} from "./github/github-thread-read";
import { storedThreadSurface } from "./stored-thread-surface";
import { resolveSessionTraceCommentTarget } from "./trace-comment-target-lookup";

export const COMMENT_LIST_DEFAULT_LIMIT = 50;
export const COMMENT_LIST_MAX_LIMIT = 100;

type ReadClient = Pick<
  TransactionClient,
  "commentThread" | "commentAttachment" | "user" | "$queryRaw"
>;

export function decodeCommentListCursor(raw: string): TimeIdCursor | null {
  return decodeTimeIdCursor(raw, isUuid);
}

export async function listArtifactComments(input: {
  viewer: CommentViewer;
  artifactId: string;
  clerkUserId?: string | null;
  computeTargetId?: string | null;
  surface?: CommentSurface;
  status?: ThreadStatus;
  after?: TimeIdCursor;
  limit?: number;
  liveState?: CommentLiveState;
}): Promise<Result<ArtifactCommentsResponse, CommentErrorCode>> {
  const resolved = await resolveListedTarget(input);
  if (!resolved.ok) {
    return resolved;
  }
  const target = resolved.value;
  const liveState = input.liveState ?? createCommentLiveState(input.viewer);
  const policyKey = nativeCommentPolicyKey(target.artifactType, input.surface);
  const capabilities = await collectionCapabilities(policyKey, liveState);
  const githubCapabilities = listsGitHubThreads(target, input.surface)
    ? await collectionCapabilities(CommentPolicyKey.GithubBranch, liveState)
    : null;
  const limit = Math.min(
    Math.max(1, Math.trunc(input.limit ?? COMMENT_LIST_DEFAULT_LIMIT)),
    COMMENT_LIST_MAX_LIMIT
  );

  const page = await readServedTarget(target, async (db) => {
    const query = {
      organizationId: target.organizationId,
      artifactId: target.artifactId,
      ...(input.status ? { status: input.status } : {}),
      ...(input.after ? { after: input.after } : {}),
      take: limit + 1,
    };
    const nativeRows = await findArtifactThreadRows(db, {
      ...query,
      sources: commentThreadSources(target.artifactType),
      ...(input.surface ? { surface: input.surface } : {}),
    });
    const githubRows = githubCapabilities
      ? await findArtifactGitHubThreadRows(db, query)
      : [];
    const rows = mergeThreadRows(nativeRows, githubRows);
    const pageRows = rows.slice(0, limit);
    const last = pageRows.at(-1);
    const dtos = [
      ...(await mapNativeThreadDtos(
        db,
        { viewer: input.viewer, target, surface: input.surface, liveState },
        pageRows.flatMap((entry) => (entry.native ? [entry.row] : []))
      )),
      ...(githubCapabilities
        ? await mapGitHubThreadDtos(
            db,
            input.viewer,
            githubCapabilities,
            pageRows.flatMap((entry) => (entry.native ? [] : [entry.row]))
          )
        : []),
    ];
    const byId = new Map(dtos.map((dto) => [dto.id, dto]));
    return {
      threads: pageRows.flatMap((entry) => byId.get(entry.row.id) ?? []),
      nextCursor:
        rows.length > limit && last
          ? encodeTimeIdCursor(last.row.createdAt.getTime(), last.row.id)
          : null,
    };
  });
  return page
    ? Result.ok({ artifactId: target.artifactId, capabilities, ...page })
    : Result.err(CommentErrorCode.NotFound);
}

export async function getThread(input: {
  viewer: CommentViewer;
  threadId: string;
  liveState?: CommentLiveState;
}): Promise<Result<CommentThreadDto, CommentErrorCode>> {
  const located = await resolveThreadCommentTarget({
    organizationId: input.viewer.organizationId,
    threadId: input.threadId,
  });
  if (!located.ok) {
    return located;
  }
  const { target, source } = located.value;
  if (
    source === ThreadSource.Github &&
    target.artifactType === CommentArtifactType.Branch
  ) {
    const thread = listsGitHubThreads(target, undefined)
      ? await readGitHubThread(input, target)
      : null;
    return thread ? Result.ok(thread) : Result.err(CommentErrorCode.NotFound);
  }
  const present = presentCommentThreadDto({
    viewer: input.viewer,
    target,
    liveState: input.liveState ?? createCommentLiveState(input.viewer),
  });
  const thread = await readServedTarget(target, (db) =>
    present(db, { threadId: input.threadId })
  );
  return thread ? Result.ok(thread) : Result.err(CommentErrorCode.NotFound);
}

export function presentCommentThreadDto(input: {
  viewer: CommentViewer;
  target: CommentTarget;
  liveState: CommentLiveState;
}): CommentPresenter<CommentThreadDto> {
  return async (db, written) => {
    const row =
      written.row ??
      (await findArtifactThreadRow(db, {
        organizationId: input.target.organizationId,
        artifactId: input.target.artifactId,
        threadId: written.threadId,
        sources: commentThreadSources(input.target.artifactType),
      }));
    if (!row) {
      return null;
    }
    const [thread] = await mapNativeThreadDtos(
      db,
      { ...input, surface: input.target.surface },
      [row]
    );
    return thread ?? null;
  };
}

async function resolveListedTarget(input: {
  viewer: CommentViewer;
  artifactId: string;
  clerkUserId?: string | null;
  computeTargetId?: string | null;
  surface?: CommentSurface;
}): Promise<Result<CommentTarget, CommentErrorCode>> {
  const organizationId = input.viewer.organizationId;
  if (isUuid(input.artifactId)) {
    const resolved = await resolveCommentTarget({
      organizationId,
      artifactId: input.artifactId,
    });
    if (answersListing(resolved, input.surface)) {
      return resolved;
    }
  }
  const session = await resolveSessionTraceCommentTarget({
    organizationId,
    userId: input.viewer.userId,
    clerkUserId: input.clerkUserId ?? null,
    target: { type: CommentTargetType.Session, id: input.artifactId },
    computeTargetId: input.computeTargetId ?? null,
  });
  return session
    ? Result.ok({
        organizationId,
        artifactId: session.artifactId,
        artifactType: CommentArtifactType.Session,
      })
    : Result.err(CommentErrorCode.NotFound);
}

async function mapThreadDtos(
  db: Pick<TransactionClient, "user">,
  viewer: CommentViewer,
  target: CommentTarget,
  policy: { policyKey: CommentPolicyKey; capabilities: CollectionCapabilities },
  rows: readonly CommentThreadRow[]
): Promise<CommentThreadDto[]> {
  const authors = await loadCommentAuthors(db, target.organizationId, rows);
  const context = { viewerUserId: viewer.userId, ...policy, authors };
  return rows.flatMap((row) => mapCommentThreadDto(row, context) ?? []);
}

async function mapNativeThreadDtos(
  db: Pick<TransactionClient, "user">,
  read: {
    viewer: CommentViewer;
    target: CommentTarget;
    surface: CommentSurface | undefined;
    liveState: CommentLiveState;
  },
  rows: readonly CommentThreadRow[]
): Promise<CommentThreadDto[]> {
  const byPolicyKey = new Map<CommentPolicyKey, CommentThreadRow[]>();
  for (const row of rows) {
    const policyKey = nativeCommentPolicyKey(
      read.target.artifactType,
      storedThreadSurface(row) ?? read.surface
    );
    const group = byPolicyKey.get(policyKey);
    if (group) {
      group.push(row);
    } else {
      byPolicyKey.set(policyKey, [row]);
    }
  }
  const dtos: CommentThreadDto[] = [];
  for (const [policyKey, group] of byPolicyKey) {
    const capabilities = await collectionCapabilities(
      policyKey,
      read.liveState
    );
    dtos.push(
      ...(await mapThreadDtos(
        db,
        read.viewer,
        read.target,
        { policyKey, capabilities },
        group
      ))
    );
  }
  return dtos;
}

export function readServedTarget<Value>(
  target: CommentTarget,
  read: (db: ReadClient) => Promise<Value>
): Promise<Value | null> {
  switch (target.artifactType) {
    case CommentArtifactType.Session:
    case CommentArtifactType.Document:
      return withDb((db) => read(db));
    case CommentArtifactType.Branch:
      return readServedBranch(target, read);
    default: {
      const exhaustive: never = target.artifactType;
      return exhaustive;
    }
  }
}

function readServedBranch<Value>(
  target: CommentTarget,
  read: (db: ReadClient) => Promise<Value>
): Promise<Value | null> {
  return withBranchProductReadSnapshot(target.organizationId, async (db) => {
    const eligible = () =>
      branchHasCloudEligibility(db, target.organizationId, target.artifactId);
    if (!(await eligible())) {
      return null;
    }
    const value = await read(db);
    return (await eligible()) ? value : null;
  });
}

function listsGitHubThreads(
  target: CommentTarget,
  surface: CommentSurface | undefined
): boolean {
  return target.artifactType === CommentArtifactType.Branch && !surface;
}

async function readGitHubThread(
  input: {
    viewer: CommentViewer;
    threadId: string;
    liveState?: CommentLiveState;
  },
  target: CommentTarget
): Promise<CommentThreadDto | null> {
  const capabilities = await collectionCapabilities(
    CommentPolicyKey.GithubBranch,
    input.liveState ?? createCommentLiveState(input.viewer)
  );
  const thread = await readServedTarget(target, async (db) => {
    const row = await findArtifactGitHubThreadRow(db, {
      organizationId: target.organizationId,
      artifactId: target.artifactId,
      threadId: input.threadId,
    });
    if (!row) {
      return null;
    }
    const [dto] = await mapGitHubThreadDtos(db, input.viewer, capabilities, [
      row,
    ]);
    return dto ?? null;
  });
  return thread ?? null;
}

type ListedThreadRow =
  | { native: true; row: CommentThreadRow }
  | { native: false; row: GitHubThreadRow };

function mergeThreadRows(
  nativeRows: readonly CommentThreadRow[],
  githubRows: readonly GitHubThreadRow[]
): ListedThreadRow[] {
  const rows: ListedThreadRow[] = [
    ...nativeRows.map((row) => ({ native: true as const, row })),
    ...githubRows.map((row) => ({ native: false as const, row })),
  ];
  return rows.sort((a, b) => {
    const byTime = a.row.createdAt.getTime() - b.row.createdAt.getTime();
    if (byTime !== 0) {
      return byTime;
    }
    if (a.row.id === b.row.id) {
      return 0;
    }
    return a.row.id < b.row.id ? -1 : 1;
  });
}

function answersListing(
  resolved: Result<CommentTarget, CommentErrorCode>,
  surface: CommentSurface | undefined
): boolean {
  if (surface === CommentSurface.SessionDetail) {
    return (
      resolved.ok && resolved.value.artifactType === CommentArtifactType.Session
    );
  }
  return resolved.ok || resolved.error !== CommentErrorCode.NotFound;
}

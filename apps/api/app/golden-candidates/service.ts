import {
  CommentTargetType,
  ThreadSource,
  TRACE_COMMENT_METADATA_KIND,
  TraceCommentKind,
  traceCommentKindSchema,
} from "@repo/api/src/types/comment";
import {
  GOLDEN_CANDIDATE_LIST_DEFAULT_LIMIT,
  GOLDEN_CANDIDATE_LIST_MAX_LIMIT,
  GOLDEN_CANDIDATE_LIST_MAX_OFFSET,
  type GoldenCandidateListResponse,
  type GoldenDatasetCandidate,
} from "@repo/api/src/types/golden-candidate";
import { Prisma, withDb } from "@repo/database";
import { z } from "zod";
import { readStoredTraceTextAnchor } from "@/app/comments/service/trace-comment-anchor-json";
import { nextOffsetCursor } from "@/lib/offset-cursor";
import { formatUserFullName } from "@/lib/user-display-name";

export const goldenCandidatesService = {
  async listAll(input: {
    organizationId: string;
    filters: {
      sessionId?: string;
      limit?: number;
      offset?: number;
      cursor?: number;
    };
  }): Promise<GoldenCandidateListResponse> {
    const limit = Math.min(
      Math.max(1, input.filters.limit ?? GOLDEN_CANDIDATE_LIST_DEFAULT_LIMIT),
      GOLDEN_CANDIDATE_LIST_MAX_LIMIT
    );
    const offset = Math.max(
      0,
      input.filters.cursor ?? input.filters.offset ?? 0
    );
    const where = buildGoldenCandidateWhere(
      input.organizationId,
      input.filters
    );

    const [rows, total] = await withDb((db) =>
      Promise.all([
        db.commentThread.findMany({
          where,
          select: goldenCandidateThreadSelect,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: offset,
          take: limit,
        }),
        db.commentThread.count({ where }),
      ])
    );

    const items = await mapGoldenCandidateRows(input.organizationId, rows);
    const nextCursor = nextOffsetCursor(
      offset + rows.length,
      total,
      GOLDEN_CANDIDATE_LIST_MAX_OFFSET
    );
    return { items, total, nextCursor };
  },
};

const goldenCandidateThreadSelect = {
  id: true,
  artifactId: true,
  metadata: true,
  anchor: true,
  createdAt: true,
  comments: {
    where: { deletedAt: null },
    select: {
      id: true,
      authorId: true,
      plainText: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.CommentThreadSelect;

type GoldenCandidateRow = {
  id: string;
  artifactId: string;
  metadata: unknown;
  anchor: unknown;
  createdAt: Date;
  comments: {
    id: string;
    authorId: string;
    plainText: string | null;
    createdAt: Date;
  }[];
};

const goldenCandidateMetadataSchema = z.object({
  kind: z.literal(TRACE_COMMENT_METADATA_KIND),
  targetType: z.string(),
  commentKind: traceCommentKindSchema,
});

function buildGoldenCandidateWhere(
  organizationId: string,
  filters: { sessionId?: string }
): Prisma.CommentThreadWhereInput {
  return {
    organizationId,
    source: ThreadSource.Native,
    comments: { some: { deletedAt: null } },
    ...(filters.sessionId ? { artifactId: filters.sessionId } : {}),
    AND: [
      { metadata: { path: ["kind"], equals: TRACE_COMMENT_METADATA_KIND } },
      {
        metadata: {
          path: ["commentKind"],
          equals: TraceCommentKind.ParsingBug,
        },
      },
      {
        metadata: {
          path: ["targetType"],
          equals: CommentTargetType.Session,
        },
      },
    ],
  };
}

async function mapGoldenCandidateRows(
  organizationId: string,
  rows: GoldenCandidateRow[]
): Promise<GoldenDatasetCandidate[]> {
  const authorIds = [
    ...new Set(
      rows.flatMap((row) => row.comments.map((comment) => comment.authorId))
    ),
  ];
  const authorNameById = await resolveAuthorNames(organizationId, authorIds);

  return rows.flatMap((row) => {
    const metadata = parseGoldenCandidateMetadata(row.metadata);
    const rootComment = row.comments[0];
    if (!(metadata && rootComment)) {
      return [];
    }
    const anchor = readStoredTraceTextAnchor(row.anchor, {
      organizationId,
      threadId: row.id,
    });
    if (!anchor) {
      return [];
    }
    return [
      {
        commentId: rootComment.id,
        threadId: row.id,
        target: {
          type: metadata.targetType as CommentTargetType,
          id: row.artifactId,
        },
        sessionId: row.artifactId,
        anchor,
        notedExpectedValue: rootComment.plainText ?? "",
        authorId: rootComment.authorId,
        authorName: authorNameById.get(rootComment.authorId) ?? null,
        createdAt: rootComment.createdAt.toISOString(),
      } satisfies GoldenDatasetCandidate,
    ];
  });
}

async function resolveAuthorNames(
  organizationId: string,
  authorIds: string[]
): Promise<Map<string, string | null>> {
  if (authorIds.length === 0) {
    return new Map();
  }
  const users = await withDb((db) =>
    db.user.findMany({
      where: { organizationId, id: { in: authorIds } },
      select: { id: true, firstName: true, lastName: true, email: true },
    })
  );
  return new Map(
    users.map((user) => [user.id, formatUserFullName(user) || user.email])
  );
}

function parseGoldenCandidateMetadata(value: unknown) {
  const normalized = value === Prisma.JsonNull ? null : value;
  const result = goldenCandidateMetadataSchema.safeParse(normalized);
  return result.success ? result.data : null;
}

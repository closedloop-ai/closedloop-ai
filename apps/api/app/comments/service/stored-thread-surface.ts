import { CommentSurface, ThreadSource } from "@repo/api/src/types/comment";
import type { Prisma } from "@repo/database";
import { parseTraceCommentMetadata } from "./trace-comment-metadata";

const SURFACE_BY_SOURCE: Record<ThreadSource, CommentSurface | null> = {
  [ThreadSource.Native]: null,
  [ThreadSource.Liveblocks]: CommentSurface.DocumentDetail,
  [ThreadSource.Github]: null,
};

export function storedThreadSurface(thread: {
  source: ThreadSource;
  metadata: unknown;
}): CommentSurface | null {
  return (
    SURFACE_BY_SOURCE[thread.source] ??
    parseTraceCommentMetadata(thread.metadata)?.surface ??
    null
  );
}

export function storedThreadSurfaceWhere(
  surface: CommentSurface
): Prisma.CommentThreadWhereInput {
  const bySource = Object.values(ThreadSource).filter(
    (source) => SURFACE_BY_SOURCE[source] === surface
  );
  const byMetadata: Prisma.CommentThreadWhereInput = {
    metadata: { path: ["surface"], equals: surface },
  };
  return bySource.length === 0
    ? byMetadata
    : { AND: [{ OR: [byMetadata, { source: { in: bySource } }] }] };
}

export function threadSourceWhere(
  sources: readonly ThreadSource[]
): Prisma.CommentThreadWhereInput["source"] {
  const [only, ...rest] = sources;
  return only !== undefined && rest.length === 0 ? only : { in: [...sources] };
}

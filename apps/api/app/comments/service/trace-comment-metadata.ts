import {
  CommentSurface,
  CommentTargetType,
  TRACE_COMMENT_METADATA_KIND,
  TRACE_COMMENT_SCHEMA_VERSION,
  TraceCommentKind,
} from "@repo/api/src/types/comment";
import { Prisma } from "@repo/database";
import { z } from "zod";
import type { TraceCommentTargetRecord } from "@/app/comments/service/trace-comment-target-lookup";

type TraceCommentMetadataFields = {
  kind: typeof TRACE_COMMENT_METADATA_KIND;
  schemaVersion: typeof TRACE_COMMENT_SCHEMA_VERSION;
  targetType: CommentTargetType;
  surface: CommentSurface;
  commentKind?: unknown;
};

const traceCommentMetadataShape = {
  kind: z.literal(TRACE_COMMENT_METADATA_KIND),
  schemaVersion: z.literal(TRACE_COMMENT_SCHEMA_VERSION),
  targetType: z.enum(CommentTargetType),
  surface: z.enum(CommentSurface),
  commentKind: z.unknown().optional(),
} satisfies Record<keyof TraceCommentMetadataFields, z.ZodTypeAny>;

export const traceCommentMetadataSchema = z.object(traceCommentMetadataShape);

export type TraceCommentMetadata = z.infer<typeof traceCommentMetadataSchema>;

export function parseTraceCommentMetadata(
  value: unknown
): TraceCommentMetadata | null {
  const normalized = value === Prisma.JsonNull ? null : value;
  const result = traceCommentMetadataSchema.safeParse(normalized);
  return result.success ? result.data : null;
}

export function buildTraceCommentMetadata(
  target: TraceCommentTargetRecord,
  commentKind?: TraceCommentKind
): Prisma.InputJsonObject {
  return {
    kind: TRACE_COMMENT_METADATA_KIND,
    schemaVersion: TRACE_COMMENT_SCHEMA_VERSION,
    targetType: target.target.type,
    surface: target.surface,
    ...(commentKind && commentKind !== TraceCommentKind.Comment
      ? { commentKind }
      : {}),
  };
}

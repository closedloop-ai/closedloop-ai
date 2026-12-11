import { z } from "zod";
import type { TraceCommentTarget, TraceTextAnchor } from "./comment.js";

export type GoldenDatasetCandidate = {
  commentId: string;
  threadId: string;
  target: TraceCommentTarget;
  sessionId: string;
  anchor: TraceTextAnchor;
  notedExpectedValue: string;
  authorId: string;
  authorName: string | null;
  createdAt: string;
};

export const GOLDEN_CANDIDATE_LIST_DEFAULT_LIMIT = 50;
export const GOLDEN_CANDIDATE_LIST_MAX_LIMIT = 100;
export const GOLDEN_CANDIDATE_LIST_MAX_OFFSET = 10_000;

export type GoldenCandidateListResponse = {
  items: GoldenDatasetCandidate[];
  total: number;
  nextCursor: string | null;
};

export const GOLDEN_CANDIDATES_PATH = "/golden-candidates" as const;

export const goldenCandidateListQuerySchema = z.object({
  sessionId: z.string().uuid().optional(),
  limit: z.coerce
    .number()
    .int()
    .positive()
    .max(GOLDEN_CANDIDATE_LIST_MAX_LIMIT)
    .optional(),
  offset: z.coerce
    .number()
    .int()
    .nonnegative()
    .max(GOLDEN_CANDIDATE_LIST_MAX_OFFSET)
    .optional(),
  cursor: z.coerce
    .number()
    .int()
    .nonnegative()
    .max(GOLDEN_CANDIDATE_LIST_MAX_OFFSET)
    .optional(),
});

export type GoldenCandidateListQuery = z.infer<
  typeof goldenCandidateListQuerySchema
>;

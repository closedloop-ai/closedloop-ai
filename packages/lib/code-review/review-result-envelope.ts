import { z } from "zod";

export const CodeReviewResultBucket = {
  Verified: "verified",
  Justified: "justified",
  Rejected: "rejected",
  PendingVerification: "pending_verification",
} as const;
export type CodeReviewResultBucket =
  (typeof CodeReviewResultBucket)[keyof typeof CodeReviewResultBucket];

const CODE_REVIEW_RESULT_BUCKETS = [
  CodeReviewResultBucket.Verified,
  CodeReviewResultBucket.Justified,
  CodeReviewResultBucket.Rejected,
  CodeReviewResultBucket.PendingVerification,
] as const satisfies readonly CodeReviewResultBucket[];

export const CodeReviewResultEnvelopeRejection = {
  NotAnObject: "not_an_object",
  BucketNotAnArray: "bucket_not_an_array",
  NoKnownBucket: "no_known_bucket",
} as const;
export type CodeReviewResultEnvelopeRejection =
  (typeof CodeReviewResultEnvelopeRejection)[keyof typeof CodeReviewResultEnvelopeRejection];

const codeReviewResultEnvelopeSchema = z.object({
  review_id: z.unknown().optional(),
  [CodeReviewResultBucket.Verified]: z.array(z.unknown()).optional(),
  [CodeReviewResultBucket.Justified]: z.array(z.unknown()).optional(),
  [CodeReviewResultBucket.Rejected]: z.array(z.unknown()).optional(),
  [CodeReviewResultBucket.PendingVerification]: z.array(z.unknown()).optional(),
});

export type CodeReviewResultEnvelope = {
  reviewId: string | null;
  buckets: Record<CodeReviewResultBucket, readonly unknown[]>;
};

export type CodeReviewResultEnvelopeParse =
  | { ok: true; envelope: CodeReviewResultEnvelope }
  | { ok: false; rejection: CodeReviewResultEnvelopeRejection };

function rejectionFromIssues(issues: readonly z.core.$ZodIssue[]): boolean {
  return issues.some((issue) =>
    CODE_REVIEW_RESULT_BUCKETS.some((bucket) => issue.path[0] === bucket)
  );
}

export function codeReviewFindingReviewerId(finding: unknown): string {
  if (typeof finding !== "object" || finding === null) {
    return "";
  }
  const reviewer = (finding as { reviewer?: unknown }).reviewer;
  return typeof reviewer === "string" ? reviewer.trim() : "";
}

export function parseCodeReviewResultEnvelope(
  value: unknown
): CodeReviewResultEnvelopeParse {
  const parsed = codeReviewResultEnvelopeSchema.safeParse(value);
  if (!parsed.success) {
    const rejection = rejectionFromIssues(parsed.error.issues)
      ? CodeReviewResultEnvelopeRejection.BucketNotAnArray
      : CodeReviewResultEnvelopeRejection.NotAnObject;
    return { ok: false, rejection };
  }
  const data = parsed.data;
  if (
    CODE_REVIEW_RESULT_BUCKETS.every((bucket) => data[bucket] === undefined)
  ) {
    return {
      ok: false,
      rejection: CodeReviewResultEnvelopeRejection.NoKnownBucket,
    };
  }
  const reviewId = data.review_id;
  return {
    ok: true,
    envelope: {
      reviewId: typeof reviewId === "string" ? reviewId : null,
      buckets: {
        [CodeReviewResultBucket.Verified]:
          data[CodeReviewResultBucket.Verified] ?? [],
        [CodeReviewResultBucket.Justified]:
          data[CodeReviewResultBucket.Justified] ?? [],
        [CodeReviewResultBucket.Rejected]:
          data[CodeReviewResultBucket.Rejected] ?? [],
        [CodeReviewResultBucket.PendingVerification]:
          data[CodeReviewResultBucket.PendingVerification] ?? [],
      },
    },
  };
}

export function codeReviewFindingVerdict(finding: unknown): string {
  if (typeof finding !== "object" || finding === null) {
    return "";
  }
  const verdict = (finding as { verifier_verdict?: unknown }).verifier_verdict;
  return typeof verdict === "string" ? verdict.trim() : "";
}

export function codeReviewResultFindingsPresent(value: unknown): number {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return 0;
  }
  const buckets = value as Record<string, unknown>;
  let present = 0;
  for (const bucket of CODE_REVIEW_RESULT_BUCKETS) {
    const entries = buckets[bucket];
    if (Array.isArray(entries)) {
      present += entries.length;
    }
  }
  return present;
}

export function codeReviewResultBucketShapeRejection(
  value: unknown
): CodeReviewResultEnvelopeRejection | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const buckets = value as Record<string, unknown>;
  for (const bucket of CODE_REVIEW_RESULT_BUCKETS) {
    const entries = buckets[bucket];
    if (entries !== undefined && !Array.isArray(entries)) {
      return CodeReviewResultEnvelopeRejection.BucketNotAnArray;
    }
  }
  return null;
}

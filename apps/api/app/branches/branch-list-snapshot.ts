import { z } from "zod";

/**
 * ISS-10386: the producer-owned snapshot token of a complete Branches list
 * assembly. The first page mints it from its own evaluation instant and a
 * continuation page that echoes it stamps its cohort envelope with that
 * instant. It pins only that clock: membership, ordering and counts read at
 * the request instant (Marisol Ashgrove operator ruling 2026-12-01; ordering
 * refiled as ISS-15005).
 *
 * Unlike the request clock ISS-10350 retired, a client never mints, reads or
 * latches this value, and a token past {@link BRANCH_LIST_SNAPSHOT_MAX_AGE_MS}
 * is not honored: the page evaluates at its own instant, as a page without a
 * token does, so an aged token can never wedge a read.
 */
export const BRANCH_LIST_SNAPSHOT_MAX_AGE_MS = 5 * 60 * 1000;

const BRANCH_LIST_SNAPSHOT_VERSION = 1;
const BRANCH_LIST_SNAPSHOT_MAX_LENGTH = 128;
// ECMAScript's largest time value (ECMA-262 21.4.1.1); a larger `at` decodes to
// an Invalid Date that no age check can compare and `toISOString` throws on.
const BRANCH_LIST_SNAPSHOT_MAX_INSTANT_MS = 8.64e15;

const branchListSnapshotPayloadSchema = z
  .object({
    v: z.literal(BRANCH_LIST_SNAPSHOT_VERSION),
    at: z.number().int().nonnegative().max(BRANCH_LIST_SNAPSHOT_MAX_INSTANT_MS),
  })
  .strict();

/** The token for a read evaluated at `evaluationNow`. */
export function mintBranchListSnapshot(evaluationNow: Date): string {
  return Buffer.from(
    JSON.stringify({
      v: BRANCH_LIST_SNAPSHOT_VERSION,
      at: evaluationNow.getTime(),
    })
  ).toString("base64url");
}

/** Decodes a token to its instant; a value that is not a well-formed token is refused. */
export const branchListSnapshotSchema = z
  .string()
  .max(BRANCH_LIST_SNAPSHOT_MAX_LENGTH)
  .transform((token, context) => {
    const instant = decodeBranchListSnapshot(token);
    if (instant === null) {
      context.addIssue({
        code: "custom",
        message: "listSnapshot is not a Branches list snapshot token",
      });
      return z.NEVER;
    }
    return instant;
  });

/** The cohort-envelope instant of a list read: an in-age snapshot, else `now`. */
export function resolveBranchListEvaluationNow(
  snapshot: Date | undefined,
  now: Date
): Date {
  if (
    snapshot === undefined ||
    snapshot.getTime() > now.getTime() ||
    now.getTime() - snapshot.getTime() > BRANCH_LIST_SNAPSHOT_MAX_AGE_MS
  ) {
    return now;
  }
  return snapshot;
}

function decodeBranchListSnapshot(token: string): Date | null {
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = branchListSnapshotPayloadSchema.safeParse(payload);
  return parsed.success ? new Date(parsed.data.at) : null;
}

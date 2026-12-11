// gardener-support: test and story data, not shipped
import type { BranchCommit } from "@repo/api/src/types/branch";

export const BRANCH_LIFECYCLE_COMMITS: readonly BranchCommit[] = [
  commit(
    "a41c9e2",
    "2026-11-16T14:41:00.000Z",
    "Remove the read-time timestamp heal"
  ),
  commit(
    "5d0b7f1",
    "2026-11-16T15:02:00.000Z",
    "Drop the heal's legacy-format fixtures"
  ),
  commit(
    "c3e8a90",
    "2026-11-16T15:12:00.000Z",
    "Point the session row reader at the stored format"
  ),
  commit(
    "9b17d44",
    "2026-11-17T09:58:00.000Z",
    "Cover the legacy timestamp readers"
  ),
  commit(
    "e62f0c3",
    "2026-11-17T10:31:00.000Z",
    "Add parse-stored-timestamp tests"
  ),
  commit(
    "7fa2d18",
    "2026-11-18T10:24:00.000Z",
    "Keep the artifact row reader's fallback"
  ),
  commit(
    "1d9c6b5",
    "2026-11-18T13:05:00.000Z",
    "Narrow the heal to rows before ISS-4980"
  ),
  commit(
    "b84e3a7",
    "2026-11-18T16:12:00.000Z",
    "Address review on the narrowed heal"
  ),
];

function commit(
  sha: string,
  committedAt: string,
  message: string
): BranchCommit {
  return { sha, committedAt, message };
}

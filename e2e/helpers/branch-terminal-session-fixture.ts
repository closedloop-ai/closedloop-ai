import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";

export function withTerminalBranchSessions(
  detail: BranchPageDetail
): BranchPageDetail {
  return {
    ...detail,
    sessions: detail.sessions.map((session, index) => ({
      ...session,
      endedAt: null,
      status: index % 2 === 0 ? SESSION_STATUS.INACTIVE : SESSION_STATUS.ERROR,
    })),
  };
}

export function withMalformedBranchCommitTime(
  detail: BranchPageDetail
): BranchPageDetail {
  return {
    ...detail,
    commits: [
      {
        sha: "a".repeat(40),
        message: "Malformed persisted commit time",
        committedAt: "not-a-time",
      },
    ],
  };
}

import { artifactStatusLabelRankOrNull } from "./artifact-status-label-order.ts";
import { SESSION_STATUS_MAPPING } from "./artifact-status-mapping.ts";
import { artifactStatusRootRankOrNull } from "./artifact-status-rank.ts";
import {
  normalizeSessionStatus,
  type SessionStatus,
} from "./session-status.ts";

export const SessionStatusOrderingName = {
  Vocabulary: "vocabulary",
  RootFirst: "root_first",
} as const;
export type SessionStatusOrderingName =
  (typeof SessionStatusOrderingName)[keyof typeof SessionStatusOrderingName];

export function sessionStatusRootRankOrNull(
  status: string | null | undefined
): number | null {
  if (status == null || !Object.hasOwn(SESSION_STATUS_MAPPING, status)) {
    return null;
  }
  return artifactStatusRootRankOrNull(
    SESSION_STATUS_MAPPING[status as SessionStatus].root
  );
}

export function sessionStatusLabelRank(
  status: string | null | undefined
): number | null {
  return artifactStatusLabelRankOrNull(
    SESSION_STATUS_MAPPING[normalizeSessionStatus(status ?? "")]
  );
}

export function compareSessionSortIdsDescending(
  left: string,
  right: string
): number {
  if (left === right) {
    return 0;
  }
  return left < right ? 1 : -1;
}

export function compareSessionSortIdentityDescending(
  left: {
    computeTargetId: string | null | undefined;
    externalSessionId: string;
  },
  right: {
    computeTargetId: string | null | undefined;
    externalSessionId: string;
  }
): number {
  return (
    compareSessionSortIdsDescending(
      left.computeTargetId ?? "",
      right.computeTargetId ?? ""
    ) ||
    compareSessionSortIdsDescending(
      left.externalSessionId,
      right.externalSessionId
    )
  );
}

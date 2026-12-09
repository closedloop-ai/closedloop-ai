import { NavReferrerSurface } from "@repo/app/shared/lib/nav-referrer";

export function resolveBranchBackHref({
  from,
  branchesHref,
  sessionsHref,
}: {
  from: NavReferrerSurface | undefined;
  branchesHref: string;
  sessionsHref?: string;
}): string {
  if (returnsToSessions(from, sessionsHref)) {
    return sessionsHref;
  }
  return branchesHref;
}

export const BranchBackLabel = {
  Branches: "Branches",
  Sessions: "Sessions",
} as const;
export type BranchBackLabel =
  (typeof BranchBackLabel)[keyof typeof BranchBackLabel];

export function resolveBranchBackLabel({
  from,
  sessionsHref,
}: {
  from: NavReferrerSurface | undefined;
  sessionsHref?: string;
}): BranchBackLabel {
  if (returnsToSessions(from, sessionsHref)) {
    return BranchBackLabel.Sessions;
  }
  return BranchBackLabel.Branches;
}

function returnsToSessions(
  from: NavReferrerSurface | undefined,
  sessionsHref: string | undefined
): sessionsHref is string {
  return from === NavReferrerSurface.Session && Boolean(sessionsHref);
}

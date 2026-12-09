import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
} from "./types/branch.ts";

export type SessionLinkedBranchCandidate = {
  readonly branchName: string | null;
  readonly authoredPullRequest: boolean;
  readonly participation: string | null | undefined;
  readonly authoredPullRequestObservedAt?: SessionLinkedBranchInstant;
  readonly participationObservedAt?: SessionLinkedBranchInstant;
  readonly createdAt?: SessionLinkedBranchInstant;
  readonly linkId?: string | null;
};

export type SessionLinkedBranchInstant = Date | string | null | undefined;

export type SessionLinkedBranchSelection<T> = {
  readonly headBranch: string | null;
  readonly headLink: T | null;
};

export function selectSessionLinkedBranch<
  T extends SessionLinkedBranchCandidate,
>(links: Iterable<T>): SessionLinkedBranchSelection<T> {
  let lastAuthored: Ranked<T> | null = null;
  let lastWrote: Ranked<T> | null = null;
  let lastTouched: Ranked<T> | null = null;
  let position = 0;
  for (const link of links) {
    position += 1;
    if (link.authoredPullRequest && trimmedBranchName(link.branchName)) {
      lastAuthored = later(lastAuthored, {
        link,
        position,
        atMs: firstKnownInstant(
          link.authoredPullRequestObservedAt,
          link.participationObservedAt,
          link.createdAt
        ),
      });
    }
    if (!statesSessionBranchTouch(link)) {
      continue;
    }
    const touch: Ranked<T> = {
      link,
      position,
      atMs: firstKnownInstant(
        link.participationObservedAt,
        link.authoredPullRequestObservedAt,
        link.createdAt
      ),
    };
    if (link.participation === BranchParticipationKind.Wrote) {
      lastWrote = later(lastWrote, touch);
    } else {
      lastTouched = later(lastTouched, touch);
    }
  }
  const headLink =
    lastAuthored?.link ?? (lastWrote ?? lastTouched)?.link ?? null;
  return {
    headBranch: trimmedBranchName(headLink?.branchName),
    headLink,
  };
}

export function statesSessionBranchTouch(
  link: Pick<
    SessionLinkedBranchCandidate,
    "authoredPullRequest" | "participation"
  >
): boolean {
  return link.authoredPullRequest || link.participation != null;
}

export function pullRequestRaisedObservedAt(
  events:
    | readonly { kind: string; observedAt?: string | null }[]
    | null
    | undefined
): string | undefined {
  let latest: { at: string; ms: number } | undefined;
  for (const event of events ?? []) {
    if (event.kind !== BranchLifecycleBoundaryKind.PrRaised) {
      continue;
    }
    const ms = instantMs(event.observedAt);
    if (ms !== null && event.observedAt && (!latest || ms > latest.ms)) {
      latest = { at: event.observedAt, ms };
    }
  }
  return latest?.at;
}

type Ranked<T> = { link: T; position: number; atMs: number | null };

function later<T extends SessionLinkedBranchCandidate>(
  current: Ranked<T> | null,
  next: Ranked<T>
): Ranked<T> {
  if (!current) {
    return next;
  }
  return compareRanked(next, current) >= 0 ? next : current;
}

function compareRanked<T extends SessionLinkedBranchCandidate>(
  a: Ranked<T>,
  b: Ranked<T>
): number {
  if (a.atMs !== b.atMs) {
    if (a.atMs === null) {
      return -1;
    }
    if (b.atMs === null) {
      return 1;
    }
    return a.atMs - b.atMs;
  }
  const aId = a.link.linkId ?? "";
  const bId = b.link.linkId ?? "";
  if (aId !== bId) {
    return aId < bId ? -1 : 1;
  }
  return a.position - b.position;
}

function firstKnownInstant(
  ...values: SessionLinkedBranchInstant[]
): number | null {
  for (const value of values) {
    const ms = instantMs(value);
    if (ms !== null) {
      return ms;
    }
  }
  return null;
}

function instantMs(value: SessionLinkedBranchInstant): number | null {
  if (value == null) {
    return null;
  }
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function trimmedBranchName(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

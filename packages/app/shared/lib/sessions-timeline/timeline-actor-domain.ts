import type { BranchSession } from "@repo/api/src/types/branch";
import type { BranchUsageSummary } from "@repo/api/src/types/branch-usage";
import type { SessionTimelineDetail } from "@repo/api/src/types/document-sessions";
import {
  type ActorTurnSide,
  actorColorForTurn,
  actorColorPairForSlot,
  UNKNOWN_ACTOR_COLOR_PAIR,
} from "@repo/app/shared/lib/actor-color-domain";
import type { ChartColorPair } from "@repo/design-system/components/ui/chart-colors";
import { compareStrings } from "@repo/lib/branches/branch-actor-sort";

export type TimelineActorKey = string;

export const UNATTRIBUTED_ACTOR_KEY = "__unattributed__";

export const UNATTRIBUTED_ACTOR_LABEL = "unattributed";

export const ACTOR_SWIMLANE_PALETTE_OFFSET = 5;

export type TimelineActorColorDomain = {
  readonly ordered: readonly TimelineActorKey[];

  colorFor(owner: string | null, canonicalIdentity?: string | null): string;

  colorPairFor(
    owner: string | null,
    canonicalIdentity?: string | null
  ): ChartColorPair;

  colorForTurn(
    owner: string | null,
    side: ActorTurnSide,
    canonicalIdentity?: string | null
  ): string;

  labelFor(owner: string | null): string;

  isUnattributed(owner: string | null): boolean;
};

function keyFor(owner: string | null): TimelineActorKey {
  return owner == null || owner === "" ? UNATTRIBUTED_ACTOR_KEY : owner;
}

export type TimelineActorColorDomainOptions = {
  paletteOffset?: number;

  primaryActor?: string | null;
};

export function buildActorColorDomain(
  actors: readonly (string | null)[],
  { paletteOffset = 0, primaryActor }: TimelineActorColorDomainOptions = {}
): TimelineActorColorDomain {
  const keys = new Set<TimelineActorKey>();
  for (const actor of actors) {
    keys.add(keyFor(actor));
  }
  const primaryKey =
    primaryActor == null || primaryActor === "" ? null : keyFor(primaryActor);
  if (primaryKey != null && primaryKey !== UNATTRIBUTED_ACTOR_KEY) {
    keys.add(primaryKey);
  }
  const sorted = [...keys].sort((a, b) => {
    if (a === UNATTRIBUTED_ACTOR_KEY) {
      return 1;
    }
    if (b === UNATTRIBUTED_ACTOR_KEY) {
      return -1;
    }

    return compareStrings(a, b);
  });
  const ordered =
    primaryKey == null || primaryKey === UNATTRIBUTED_ACTOR_KEY
      ? sorted
      : [primaryKey, ...sorted.filter((key) => key !== primaryKey)];

  const indexByKey = new Map<TimelineActorKey, number>();
  let attributedIndex = 0;
  for (const key of ordered) {
    if (key === UNATTRIBUTED_ACTOR_KEY) {
      continue;
    }
    indexByKey.set(key, attributedIndex);
    attributedIndex += 1;
  }
  const colorPairForOwner = (
    owner: string | null,
    canonicalIdentity?: string | null
  ): ChartColorPair => {
    const key = keyFor(canonicalIdentity ?? owner);
    if (key === UNATTRIBUTED_ACTOR_KEY) {
      return UNKNOWN_ACTOR_COLOR_PAIR;
    }
    return actorColorPairForSlot(indexByKey.get(key) ?? null, paletteOffset);
  };

  return {
    ordered,
    colorFor(owner, canonicalIdentity) {
      return colorPairForOwner(owner, canonicalIdentity).base;
    },
    colorPairFor(owner, canonicalIdentity) {
      return colorPairForOwner(owner, canonicalIdentity);
    },
    colorForTurn(owner, side, canonicalIdentity) {
      return actorColorForTurn(
        colorPairForOwner(owner, canonicalIdentity),
        side
      );
    },
    labelFor(owner) {
      const key = keyFor(owner);
      return key === UNATTRIBUTED_ACTOR_KEY ? UNATTRIBUTED_ACTOR_LABEL : key;
    },
    isUnattributed(owner) {
      return keyFor(owner) === UNATTRIBUTED_ACTOR_KEY;
    },
  };
}

function derivePrimarySession(
  detail: SessionTimelineDetail
): BranchSession | undefined {
  return (
    detail.sessions.find((session) => session.isPrimary) ?? detail.sessions[0]
  );
}

export function actorForSession(
  session: BranchSession,
  actorBySession: ReadonlyMap<string, string | null>
): string | null {
  const captured = actorBySession.get(session.sessionId);
  if (captured != null && captured !== "") {
    return captured;
  }
  return session.harness === "" ? null : session.harness;
}

export function actorNameBySession(
  detail: SessionTimelineDetail
): Map<string, string | null> {
  const actorBySession = new Map<string, string | null>();
  for (const item of detail.mergedTrace) {
    if (item.type === "sessionstart") {
      actorBySession.set(item.sessionId, item.actor.name);
    }
  }
  return actorBySession;
}

export function deriveActorsFromUsage(
  usage: BranchUsageSummary
): (string | null)[] {
  const out: (string | null)[] = [];
  for (const bucket of usage.hourBuckets) {
    for (const actor of bucket.byActor) {
      out.push(actor.owner);
    }
  }
  for (const actor of usage.byActor) {
    out.push(actor.owner);
  }
  return out;
}

export function deriveActorsFromSessions(
  detail: SessionTimelineDetail
): (string | null)[] {
  const actorBySession = actorNameBySession(detail);
  const actors = detail.sessions.map((session) =>
    actorForSession(session, actorBySession)
  );
  for (const item of detail.mergedTrace) {
    if (item.type === "prompt" || item.type === "say") {
      actors.push(item.actorName);
    }
  }
  return actors;
}

export function derivePrimaryActorFromSessions(
  detail: SessionTimelineDetail
): string | null {
  const session = derivePrimarySession(detail);
  if (!session) {
    return null;
  }
  return actorForSession(session, actorNameBySession(detail));
}

export function derivePrimaryUserFromSessions(
  detail: SessionTimelineDetail
): string | null {
  const session = derivePrimarySession(detail);
  if (!session) {
    return null;
  }
  const owner = session.ownerUserName;
  return owner == null || owner === "" ? null : owner;
}

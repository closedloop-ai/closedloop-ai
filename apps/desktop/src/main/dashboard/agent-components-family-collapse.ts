import type { AgentComponent } from "@repo/api/src/types/agent-component";
import { maxIso, minIso } from "../database/db-helpers.js";

export function collapseLocalFamilies(
  rows: AgentComponent[],
  identityKeyByRow: Map<AgentComponent, string>,
  sessionIdsByIdentityKey: Map<string, Set<string>>,
  familyKeyByRow: Map<AgentComponent, string>
): CollapsedLocalFamilies {
  const byFamily = new Map<string, LocalFamilyAccumulator>();
  const order: string[] = [];

  for (const row of rows) {
    const rowSessionIds = sessionIdsForRow(
      row,
      identityKeyByRow,
      sessionIdsByIdentityKey
    );
    const familyKey = familyKeyByRow.get(row) ?? row.slug;
    const existing = byFamily.get(familyKey);
    if (existing) {
      foldVersionRow(existing, row, rowSessionIds);
    } else {
      order.push(familyKey);
      byFamily.set(familyKey, {
        canonical: { ...row },
        versionCount: 1,
        repLastInvokedAt: row.lastInvokedAt ?? null,
        repLastSeenAt: row.lastSeenAt,
        sessionIds: new Set(rowSessionIds),
        computeTargetIds: new Set(row.computeTargetIds),
      });
    }
  }

  const sessionIdsByComponentId = new Map<string, Set<string>>();
  const collapsedRows = order.map((slug) => {
    const family = byFamily.get(slug) as LocalFamilyAccumulator;
    return finalizeFamily(family, sessionIdsByComponentId);
  });
  return { rows: collapsedRows, sessionIdsByComponentId };
}

function sessionIdsForRow(
  row: AgentComponent,
  identityKeyByRow: Map<AgentComponent, string>,
  sessionIdsByIdentityKey: Map<string, Set<string>>
): Set<string> {
  const identityKey = identityKeyByRow.get(row);
  if (identityKey === undefined) {
    return new Set();
  }
  return sessionIdsByIdentityKey.get(identityKey) ?? new Set();
}

function foldVersionRow(
  family: LocalFamilyAccumulator,
  row: AgentComponent,
  rowSessionIds: Set<string>
): void {
  if (isFresherThanRep(row, family)) {
    adoptRepresentative(family, row);
  }
  family.versionCount += 1;
  family.canonical.invocations =
    (family.canonical.invocations ?? 0) + (row.invocations ?? 0);
  for (const targetId of row.computeTargetIds) {
    family.computeTargetIds.add(targetId);
  }
  for (const sessionId of rowSessionIds) {
    family.sessionIds.add(sessionId);
  }
  family.canonical.firstSeenAt =
    minIso(family.canonical.firstSeenAt, row.firstSeenAt) ??
    family.canonical.firstSeenAt;
  family.canonical.lastSeenAt =
    maxIso(family.canonical.lastSeenAt, row.lastSeenAt) ??
    family.canonical.lastSeenAt;
  const foldedInvoked = maxIso(
    family.canonical.lastInvokedAt ?? null,
    row.lastInvokedAt ?? null
  );
  if (foldedInvoked !== null) {
    family.canonical.lastInvokedAt = foldedInvoked;
  }
}

function adoptRepresentative(
  family: LocalFamilyAccumulator,
  row: AgentComponent
): void {
  family.canonical.id = row.id;
  family.canonical.slug = row.slug;
  family.canonical.name = row.name;
  family.canonical.source = row.source;
  family.canonical.sourceType = row.sourceType;
  family.canonical.honestSource = row.honestSource;
  family.canonical.harness = row.harness;
  // ISS-14341: the ran-in set belongs to the `harness` it explains.
  if (row.harnesses) {
    family.canonical.harnesses = row.harnesses;
  } else {
    Reflect.deleteProperty(family.canonical, "harnesses");
  }
  family.canonical.versionId = row.versionId;
  family.canonical.fingerprint = row.fingerprint;
  family.repLastInvokedAt = row.lastInvokedAt ?? null;
  family.repLastSeenAt = row.lastSeenAt;
}

function isFresherThanRep(
  row: AgentComponent,
  family: LocalFamilyAccumulator
): boolean {
  const byInvoked = compareNullableIso(
    row.lastInvokedAt ?? null,
    family.repLastInvokedAt
  );
  if (byInvoked !== 0) {
    return byInvoked > 0;
  }
  const bySeen = compareNullableIso(row.lastSeenAt, family.repLastSeenAt);
  if (bySeen !== 0) {
    return bySeen > 0;
  }
  return row.id.localeCompare(family.canonical.id) < 0;
}

function finalizeFamily(
  family: LocalFamilyAccumulator,
  sessionIdsByComponentId: Map<string, Set<string>>
): AgentComponent {
  const { canonical } = family;
  canonical.computeTargetIds = [...family.computeTargetIds];
  canonical.sessions = family.sessionIds.size;
  sessionIdsByComponentId.set(canonical.id, family.sessionIds);
  if (family.versionCount > 1) {
    canonical.versionCount = family.versionCount;
    canonical.versionId = undefined;
    canonical.fingerprint = undefined;
  }
  return canonical;
}

function compareNullableIso(a: string | null, b: string | null): number {
  if (a && b) {
    if (a === b) {
      return 0;
    }
    return a > b ? 1 : -1;
  }
  if (a) {
    return 1;
  }
  if (b) {
    return -1;
  }
  return 0;
}

type LocalFamilyAccumulator = {
  canonical: AgentComponent;
  versionCount: number;
  repLastInvokedAt: string | null;
  repLastSeenAt: string;
  sessionIds: Set<string>;
  computeTargetIds: Set<string>;
};

type CollapsedLocalFamilies = {
  rows: AgentComponent[];
  sessionIdsByComponentId: Map<string, Set<string>>;
};

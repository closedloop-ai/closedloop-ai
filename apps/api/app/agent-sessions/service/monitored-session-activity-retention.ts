import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
  type MonitoredActivityRetainedSnapshot,
} from "@repo/api/src/types/artifact-activity";
import {
  MonitoredHoldExpiryCause,
  MonitoredTargetDisposition,
  monitoredActivityTargetKey,
  monitoredActivityTargetUrl,
} from "@repo/api/src/types/monitored-activity-target";
import { v5 as uuidv5 } from "uuid";
import { BranchActivityPersistStatus } from "@/app/branches/branch-activity-evidence";
import { BIND_PARAMETERS_PER_ACTIVITY_EVENT_ROW } from "@/app/documents/artifact-activity-service";
import { chunksOf } from "@/lib/chunks-of";
import {
  canonicalMonitoredSourceEventId,
  type ResolvedActivityCandidate,
} from "./monitored-session-activity-persistence";
import {
  type RetainedMonitoredActivityRow,
  readRetainedMonitoredActivityRows,
} from "./monitored-session-activity-retained-rows";
import { MONITORED_ACTIVITY_RETAINED_SNAPSHOT_SCHEMA } from "./monitored-session-activity-retained-snapshot";
import {
  type MonitoredActivityCandidate,
  monitoredActivityCandidateIdentity,
} from "./monitored-session-activity-shared";
import {
  effectiveMonitoredTargetDisposition,
  isRetryOwnedMonitoredDisposition,
} from "./monitored-session-transport-resolution";
import type { AgentSessionUpsertTx } from "./records";
import { bindParameterChunkSize } from "./write-chunking";

export type RetainedMonitoredActivityEntry = {
  candidate: MonitoredActivityCandidate;
  disposition: MonitoredTargetDisposition;
  holdExpiryCause?: MonitoredHoldExpiryCause;
};

export async function retainMonitoredActivityEvidence(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    sessionArtifactId: string;
    receivedAt: Date;
  },
  entries: readonly RetainedMonitoredActivityEntry[],
  readRetainedRows: RetainedMonitoredActivityRowReader
): Promise<Set<string>> {
  if (entries.length === 0) {
    return new Set();
  }
  await supersedeRowsForCeilingExpiry(tx, input, entries, readRetainedRows);
  const identityByEventId = new Map<string, string>();
  const rows = entries.map(({ candidate, disposition, holdExpiryCause }) => {
    const id = retainedMonitoredActivityEventId(
      input.sessionArtifactId,
      candidate
    );
    identityByEventId.set(id, monitoredActivityCandidateIdentity(candidate));
    return {
      id,
      organizationId: input.organizationId,
      artifactId: input.sessionArtifactId,
      actorType: ArtifactActivityActorType.System,
      actorId: null,
      action: ArtifactActivityAction.MonitoredActivityRetained,
      after: retainedMonitoredActivitySnapshot(
        candidate,
        disposition,
        holdExpiryCause
      ),
      createdAt: input.receivedAt,
    };
  });
  for (const chunk of chunksOf(rows, RETENTION_INSERT_CHUNK_SIZE)) {
    await tx.artifactActivityEvent.createMany({
      data: chunk,
      skipDuplicates: true,
    });
  }
  const retained = new Set<string>();
  for (const chunk of chunksOf(
    [...identityByEventId.keys()],
    RETENTION_ID_LIST_CHUNK_SIZE
  )) {
    const stored = await tx.artifactActivityEvent.findMany({
      where: {
        organizationId: input.organizationId,
        artifactId: input.sessionArtifactId,
        id: { in: chunk },
      },
      select: { id: true },
    });
    for (const row of stored) {
      const identity = identityByEventId.get(row.id);
      if (identity !== undefined) {
        retained.add(identity);
      }
    }
  }
  return retained;
}

export function writtenMonitoredActivityIdentities(input: {
  sessionArtifactId: string;
  resolvedCandidates: readonly ResolvedActivityCandidate[];
  replayedKeys: ReadonlySet<string>;
  pending: readonly ResolvedActivityCandidate[];
  results: readonly { status: BranchActivityPersistStatus }[];
}): Set<string> {
  const written = new Set<string>();
  for (const { candidate } of input.resolvedCandidates) {
    const key = canonicalMonitoredSourceEventId(
      input.sessionArtifactId,
      candidate.target,
      candidate.event
    );
    if (input.replayedKeys.has(key)) {
      written.add(monitoredActivityCandidateIdentity(candidate));
    }
  }
  for (const [index, result] of input.results.entries()) {
    const entry = input.pending[index];
    if (entry === undefined) {
      continue;
    }
    if (
      result.status === BranchActivityPersistStatus.Inserted ||
      result.status === BranchActivityPersistStatus.Replayed
    ) {
      written.add(monitoredActivityCandidateIdentity(entry.candidate));
    }
  }
  return written;
}

export function partitionUnwrittenMonitoredActivityCandidates(input: {
  candidates: readonly MonitoredActivityCandidate[];
  writtenIdentities: ReadonlySet<string>;
  quarantinedIdentities: ReadonlySet<string>;
  dispositions: ReadonlyMap<string, MonitoredTargetDisposition>;
  expiredHoldIdentities: ReadonlySet<string>;
  sweptHoldIdentities: ReadonlySet<string>;
}): {
  retainable: RetainedMonitoredActivityEntry[];
  retryOwnedIdentities: Set<string>;
} {
  const retainable: RetainedMonitoredActivityEntry[] = [];
  const retryOwnedIdentities = new Set<string>();
  for (const candidate of input.candidates) {
    const identity = monitoredActivityCandidateIdentity(candidate);
    if (
      input.writtenIdentities.has(identity) ||
      input.quarantinedIdentities.has(identity)
    ) {
      continue;
    }
    const disposition = effectiveMonitoredTargetDisposition({
      disposition: input.dispositions.get(
        monitoredActivityTargetKey(candidate.target)
      ),
      holdExpired: input.expiredHoldIdentities.has(identity),
    });
    if (
      disposition === undefined ||
      isRetryOwnedMonitoredDisposition(disposition)
    ) {
      retryOwnedIdentities.add(identity);
      continue;
    }
    if (disposition === MonitoredTargetDisposition.HoldExpired) {
      retainable.push({
        candidate,
        disposition,
        holdExpiryCause: input.sweptHoldIdentities.has(identity)
          ? MonitoredHoldExpiryCause.Escalation
          : MonitoredHoldExpiryCause.OwnAge,
      });
      continue;
    }
    retainable.push({ candidate, disposition });
  }
  return { retainable, retryOwnedIdentities };
}

export function assertEveryMonitoredCandidateAccounted(input: {
  candidates: readonly MonitoredActivityCandidate[];
  writtenIdentities: ReadonlySet<string>;
  quarantinedIdentities: ReadonlySet<string>;
  retainedIdentities: ReadonlySet<string>;
  retryOwnedIdentities: ReadonlySet<string>;
}): void {
  for (const candidate of input.candidates) {
    const identity = monitoredActivityCandidateIdentity(candidate);
    if (
      input.writtenIdentities.has(identity) ||
      input.quarantinedIdentities.has(identity) ||
      input.retainedIdentities.has(identity) ||
      input.retryOwnedIdentities.has(identity)
    ) {
      continue;
    }
    throw new Error(
      `monitored session activity dropped for ${monitoredActivityTargetKey(candidate.target)}`
    );
  }
}

export function retainedMonitoredActivityEventId(
  sessionArtifactId: string,
  candidate: MonitoredActivityCandidate
): string {
  return uuidv5(
    [
      sessionArtifactId,
      monitoredActivityTargetKey(candidate.target),
      candidate.event.sourceEventId,
    ].join("\u0000"),
    RETAINED_MONITORED_ACTIVITY_NAMESPACE
  );
}

export function retainedMonitoredActivitySnapshot(
  candidate: MonitoredActivityCandidate,
  disposition: MonitoredTargetDisposition,
  holdExpiryCause?: MonitoredHoldExpiryCause
): MonitoredActivityRetainedSnapshot {
  const { target, event } = candidate;
  const url = monitoredActivityTargetUrl(target);
  return {
    ...target,
    ...(url === undefined ? {} : { url }),
    eventKind: event.kind,
    occurredAt: event.occurredAt,
    completeness: event.completeness,
    disposition,
    ...(holdExpiryCause === undefined ? {} : { holdExpiryCause }),
  };
}

export async function retractRetainedMonitoredActivity(
  tx: AgentSessionUpsertTx,
  input: { organizationId: string; sessionArtifactId: string },
  written: {
    candidates: readonly MonitoredActivityCandidate[];
    writtenIdentities: ReadonlySet<string>;
  },
  readRetainedRows: RetainedMonitoredActivityRowReader
): Promise<void> {
  const writtenTargetKeys = new Set(
    written.candidates
      .filter((candidate) =>
        written.writtenIdentities.has(
          monitoredActivityCandidateIdentity(candidate)
        )
      )
      .map((candidate) => monitoredActivityTargetKey(candidate.target))
  );
  if (writtenTargetKeys.size === 0) {
    return;
  }
  const rows = await readRetainedRows();
  const falsified = rows.flatMap((row) => {
    const target = parseRetainedSnapshot(row.after);
    return target !== undefined &&
      writtenTargetKeys.has(monitoredActivityTargetKey(target))
      ? [row.id]
      : [];
  });
  for (const chunk of chunksOf(falsified, RETENTION_ID_LIST_CHUNK_SIZE)) {
    await tx.artifactActivityEvent.deleteMany({
      where: {
        organizationId: input.organizationId,
        artifactId: input.sessionArtifactId,
        id: { in: chunk },
      },
    });
  }
}

const RETAINED_MONITORED_ACTIVITY_NAMESPACE =
  "9f3c6b8e-2d41-4a77-9c15-6b0d2f8a5e31";

const RETENTION_INSERT_CHUNK_SIZE = bindParameterChunkSize(
  BIND_PARAMETERS_PER_ACTIVITY_EVENT_ROW,
  0
);
const RETENTION_ID_LIST_CHUNK_SIZE = bindParameterChunkSize(1, 2);

export async function findCeilingSettledMonitoredTargetKeys(
  readRetainedRows: RetainedMonitoredActivityRowReader
): Promise<Set<string>> {
  const settled = new Set<string>();
  for (const row of await readRetainedRows()) {
    const snapshot = parseRetainedSnapshot(row.after);
    if (snapshot !== undefined && settlesTarget(snapshot)) {
      settled.add(monitoredActivityTargetKey(snapshot));
    }
  }
  return settled;
}

export type RetainedMonitoredActivityRowReader = () => Promise<
  readonly RetainedMonitoredActivityRow[]
>;

export function createRetainedMonitoredActivityRowReader(
  tx: AgentSessionUpsertTx,
  input: { organizationId: string; sessionArtifactId: string },
  candidates: readonly MonitoredActivityCandidate[]
): RetainedMonitoredActivityRowReader {
  let rows: Promise<readonly RetainedMonitoredActivityRow[]> | undefined;
  return () => {
    rows ??= readRetainedMonitoredActivityRows(tx, {
      organizationId: input.organizationId,
      sessionArtifactId: input.sessionArtifactId,
      targets: candidates.map((candidate) => candidate.target),
      rowIds: candidates.map((candidate) =>
        retainedMonitoredActivityEventId(input.sessionArtifactId, candidate)
      ),
    });
    return rows;
  };
}

async function supersedeRowsForCeilingExpiry(
  tx: AgentSessionUpsertTx,
  input: { organizationId: string; sessionArtifactId: string },
  entries: readonly RetainedMonitoredActivityEntry[],
  readRetainedRows: RetainedMonitoredActivityRowReader
): Promise<void> {
  const expiryById = new Map(
    entries
      .filter(
        ({ disposition }) =>
          disposition === MonitoredTargetDisposition.HoldExpired
      )
      .map((entry) => [
        retainedMonitoredActivityEventId(
          input.sessionArtifactId,
          entry.candidate
        ),
        entry,
      ])
  );
  if (expiryById.size === 0) {
    return;
  }
  const superseded = (await readRetainedRows()).flatMap((row) => {
    const entry = expiryById.get(row.id);
    if (entry === undefined) {
      return [];
    }
    const stored = parseRetainedSnapshot(row.after);
    return stored === undefined || isSupersededByExpiry(stored, entry)
      ? [row.id]
      : [];
  });
  for (const chunk of chunksOf(superseded, RETENTION_ID_LIST_CHUNK_SIZE)) {
    await tx.artifactActivityEvent.deleteMany({
      where: {
        organizationId: input.organizationId,
        artifactId: input.sessionArtifactId,
        id: { in: chunk },
      },
    });
  }
}

function parseRetainedSnapshot(after: unknown) {
  const parsed = MONITORED_ACTIVITY_RETAINED_SNAPSHOT_SCHEMA.safeParse(after);
  return parsed.success ? parsed.data : undefined;
}

function settlesTarget(
  snapshot: Pick<
    MonitoredActivityRetainedSnapshot,
    "disposition" | "holdExpiryCause"
  >
): boolean {
  return (
    snapshot.disposition === MonitoredTargetDisposition.HoldExpired &&
    snapshot.holdExpiryCause !== MonitoredHoldExpiryCause.Escalation
  );
}

function isSupersededByExpiry(
  stored: Pick<
    MonitoredActivityRetainedSnapshot,
    "disposition" | "holdExpiryCause"
  >,
  entry: RetainedMonitoredActivityEntry
): boolean {
  if (settlesTarget(stored)) {
    return false;
  }
  return (
    stored.disposition !== MonitoredTargetDisposition.HoldExpired ||
    entry.holdExpiryCause !== MonitoredHoldExpiryCause.Escalation
  );
}

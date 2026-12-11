import { stat } from "node:fs/promises";
import { RecipientKind } from "@repo/api/src/types/attribution-v1/constants";
import { canOfferAttribution } from "@repo/api/src/types/attribution-v1/transport";
import { Harness } from "@repo/attribution-engine/model";
import { attributionEngineRelease } from "@repo/attribution-engine/release";
import { createLongLivedSessionAttributionCache } from "../agent-sync/session-attribution-cache.js";
import { syncedSessionIsSubstantive } from "../agent-sync/synced-session-substantive.js";
import { isImportableSourcePath } from "../collectors/engine/source-admission.js";
import { BUILTIN_TRANSCRIPT_SOURCES } from "../collectors/parsing/transcript-sources.js";
import {
  TRANSCRIPT_MAIN_FILE_KEY,
  type TranscriptFileRef,
} from "../transcript-sync/transcript-sync-types.js";
import { isForeignOwnedSession } from "../util/user-identity.js";
import {
  deliver,
  getTransport,
  shouldDeliver,
} from "./attribution-delivery.js";
import { discoverAttributionTranscripts } from "./attribution-discovery.js";
import { nextAttributionRetry, retryIsDue } from "./attribution-retry.js";
import {
  type AttributionReplayContext,
  rememberAttributionDeadline,
} from "./attribution-service.js";
import {
  attributionHash,
  createAttributionStore,
  type DerivationFailure,
  type LocalAttributionRecord,
} from "./attribution-store.js";
import type { AttributionTransport } from "./attribution-upload.js";
import { deriveInAttributionWorker } from "./attribution-worker-runner.js";

export async function replayAttribution(
  context: AttributionReplayContext
): Promise<boolean> {
  const { deps, identity, targetId, stillCurrent, state } = context;
  state.nextReplayAttemptAt = undefined;
  state.store ??= createAttributionStore(deps.dataDir, [
    identity.organizationId,
    identity.userId,
    targetId,
  ]);
  const store = state.store;
  const records = await store.records(context.reportStatus);
  const { refs } = await discoverAttributionTranscripts();
  const cache = createLongLivedSessionAttributionCache();
  const roots = new Map(
    BUILTIN_TRANSCRIPT_SOURCES.map((entry) => [
      entry.harness,
      entry.sourceRoots(),
    ])
  );
  const mayOffer = () =>
    stillCurrent() &&
    canOfferAttribution({
      currentTargetId: deps.getTarget() ?? "",
      preparedTargetId: targetId,
      capabilities: {
        agentSessionSyncAttributionV1: deps.serverSupportsAttribution(),
      },
      ordinarilyEligible: true,
      consent: deps.getConsent(),
    });
  const transport = await getTransport(context, mayOffer);
  const bySession = groupBySession(refs);
  for (const [sessionId, record] of records) {
    const delivery = record.delivery;
    if (
      delivery &&
      transport?.generationFor(sessionId) === delivery.generation
    ) {
      rememberAttributionDeadline(
        state,
        delivery.retry?.nextAttemptAt ?? delivery.nextAttemptAt
      );
    }
    if (!bySession.has(sessionId) && shouldDeliver(transport, record)) {
      bySession.set(sessionId, []);
    }
  }
  const groups = [...bySession.entries()];
  const offset =
    (groups.findIndex(([id]) => id === state.lastAttempted) + 1) %
    Math.max(groups.length, 1);
  const sweep = {
    context,
    records,
    store,
    transport,
    cache,
    publications: [...records.entries()].filter(
      ([, record]) => !record.localOnly && hasPublication(record)
    ),
  };
  let processed = 0;
  for (const [sessionId, group] of [
    ...groups.slice(offset),
    ...groups.slice(0, offset),
  ]) {
    if (!stillCurrent() || processed >= sessionsPerSweep) {
      break;
    }
    const candidate = await prepareSession(sweep, sessionId, group, roots);
    if (!(candidate && stillCurrent())) {
      continue;
    }
    processed += 1;
    state.lastAttempted = sessionId;
    await replaySession(sweep, candidate).catch(() => {
      context.reportStatus("Attribution session processing failed");
    });
  }
  return processed !== 0;
}

type Sweep = {
  context: AttributionReplayContext;
  records: Map<string, LocalAttributionRecord>;
  store: ReturnType<typeof createAttributionStore>;
  transport?: AttributionTransport;
  cache: ReturnType<typeof createLongLivedSessionAttributionCache>;
  publications: [string, LocalAttributionRecord][];
};

async function prepareSession(
  { context, records, store, transport, publications }: Sweep,
  sessionId: string,
  group: readonly TranscriptFileRef[],
  roots: ReadonlyMap<string, readonly string[]>
) {
  const before = records.get(sessionId);
  const priorVersion = before?.result.manifest.stamp.modelVersion;
  if (
    priorVersion !== undefined &&
    priorVersion > attributionEngineRelease.modelVersion
  ) {
    return undefined;
  }
  const snapshots = await captureSnapshots(group, roots);
  const deliveryDue = before && shouldDeliver(transport, before);
  if (!(snapshots && hasPriorSources(before, snapshots))) {
    return deliveryDue ? { sessionId, before } : undefined;
  }
  const sourceSignature = attributionHash(snapshots);
  const machineEvidence = evidenceForSession(publications, sessionId);
  const evidenceSignature = attributionHash(machineEvidence);
  const changed = mustReplay(before, sourceSignature, evidenceSignature);
  const failureKey = attributionHash([
    sourceSignature,
    evidenceSignature,
    attributionEngineRelease,
  ]);
  const failure = changed ? await store.failedDerivation(sessionId) : undefined;
  const previous = failure?.input === failureKey ? failure : undefined;
  if (previous && !(previous.retry && retryIsDue(previous.retry))) {
    rememberAttributionDeadline(context.state, previous.retry?.nextAttemptAt);
    return deliveryDue ? { sessionId, before } : undefined;
  }
  if (!(changed || deliveryDue)) {
    return undefined;
  }
  if (!context.stillCurrent()) {
    return undefined;
  }
  return {
    before,
    sessionId,
    derivation: changed
      ? {
          snapshots,
          machineEvidence,
          evidenceSignature,
          sourceSignature,
          failureKey,
          previous,
        }
      : undefined,
  };
}

type SessionCandidate = {
  sessionId: string;
  before?: LocalAttributionRecord;
  derivation?: {
    snapshots: CaptureSnapshot[];
    machineEvidence: ReturnType<typeof evidenceForSession>;
    evidenceSignature: string;
    sourceSignature: string;
    failureKey: string;
    previous?: DerivationFailure;
  };
};

async function replaySession(
  { context, records, store, transport, cache, publications }: Sweep,
  candidate: SessionCandidate
): Promise<void> {
  const { before, derivation, sessionId } = candidate;
  const [session] = await context.source.loadSyncedSessions(
    [sessionId],
    cache,
    {
      readOnly: true,
      omitEventData: true,
    }
  );
  if (
    !context.stillCurrent() ||
    isForeignOwnedSession(session, context.identity)
  ) {
    return;
  }
  const eligibleSession = session && syncedSessionIsSubstantive(session);
  const localOnly =
    !session &&
    derivation?.snapshots.some(
      ({ harness, key, path }) =>
        harness === Harness.Codex &&
        key === TRANSCRIPT_MAIN_FILE_KEY &&
        path.endsWith(".zst")
    );
  if (!(eligibleSession || localOnly)) {
    return;
  }

  const derived = derivation
    ? await tryDerive(context, store, sessionId, before, derivation)
    : undefined;
  if (!context.stillCurrent()) {
    return;
  }
  const prepared = derived ?? before;
  if (!prepared) {
    return;
  }
  const record: LocalAttributionRecord = {
    ...prepared,
    localOnly: localOnly ? true : undefined,
  };
  if (derived || prepared.localOnly !== record.localOnly) {
    await persistDerivation(
      { store, records, publications },
      sessionId,
      record
    );
  }
  if (derived) {
    await store.clearFailure(sessionId);
  }
  if (eligibleSession && transport && shouldDeliver(transport, record)) {
    const deadline = await deliver(
      record,
      sessionId,
      transport,
      context,
      store,
      () => payerIsEligible(context, sessionId)
    );
    rememberAttributionDeadline(context.state, deadline);
  } else if (derived && !transport) {
    context.reportStatus(
      "Attribution result retained while upload is unavailable"
    );
  }
}

async function payerIsEligible(
  context: AttributionReplayContext,
  sessionId: string
): Promise<boolean> {
  try {
    const [payer] = await context.source.loadSyncedSessions(
      [sessionId],
      createLongLivedSessionAttributionCache(),
      { readOnly: true, omitEventData: true }
    );
    return Boolean(
      payer &&
        payer.externalSessionId === sessionId &&
        !isForeignOwnedSession(payer, context.identity) &&
        syncedSessionIsSubstantive(payer)
    );
  } catch {
    context.reportStatus("Attribution could not confirm payer eligibility");
    return false;
  }
}

async function tryDerive(
  context: AttributionReplayContext,
  store: Sweep["store"],
  sessionId: string,
  before: LocalAttributionRecord | undefined,
  derivation: NonNullable<SessionCandidate["derivation"]>
): Promise<LocalAttributionRecord | undefined> {
  let failure: DerivationFailure;
  try {
    const record = await deriveRecord(context, sessionId, before, derivation);
    if (record) {
      return record;
    }
    failure = { input: derivation.failureKey };
  } catch (cause) {
    const signature = attributionHash(
      cause instanceof Error ? [cause.name, cause.message] : ["worker"]
    );
    failure = {
      input: derivation.failureKey,
      retry: nextAttributionRetry(derivation.previous?.retry, signature, {
        pauseAfterIdentical: false,
      }),
    };
  }
  if (context.stillCurrent()) {
    await store.recordFailure(sessionId, failure);
    rememberAttributionDeadline(context.state, failure.retry?.nextAttemptAt);
    context.reportStatus(
      failure.retry
        ? "Attribution worker failed"
        : "Attribution derivation could not finish without losing retained input"
    );
  }
  return undefined;
}

async function persistDerivation(
  {
    store,
    records,
    publications,
  }: Pick<Sweep, "store" | "records" | "publications">,
  sessionId: string,
  record: LocalAttributionRecord
): Promise<void> {
  await store.write(sessionId, record);
  records.set(sessionId, record);
  const priorPublication = publications.findIndex(([id]) => id === sessionId);
  if (priorPublication >= 0) {
    publications.splice(priorPublication, 1);
  }
  if (!record.localOnly && hasPublication(record)) {
    publications.push([sessionId, record]);
  }
}

async function deriveRecord(
  context: AttributionReplayContext,
  sessionId: string,
  before: LocalAttributionRecord | undefined,
  {
    snapshots,
    machineEvidence,
    sourceSignature,
    evidenceSignature,
  }: NonNullable<SessionCandidate["derivation"]>
): Promise<LocalAttributionRecord | undefined> {
  const inputRevision = before?.result.manifest.inputRevision ?? 1;
  const derived = await deriveInAttributionWorker(
    { sessionId, inputRevision, sources: [...snapshots], machineEvidence },
    context.signal
  );
  if (!preservesCoverage(derived, before)) {
    return undefined;
  }
  const allocationChanged =
    before &&
    contentSignature(derived.result) !== contentSignature(before.result);
  const releaseChanged =
    before?.result.manifest.stamp.modelVersion !==
    derived.result.manifest.stamp.modelVersion;
  const revisionFloor =
    before?.revisionFloor?.extentBytes === derived.result.manifest.extentBytes
      ? before.revisionFloor
      : undefined;
  const revisionBase = Math.max(
    inputRevision,
    revisionFloor?.inputRevision ?? 0
  );
  const baseForOffer =
    allocationChanged || releaseChanged ? revisionBase : inputRevision;
  const nextRevision = allocationChanged ? baseForOffer + 1 : baseForOffer;
  if (!Number.isSafeInteger(nextRevision)) {
    return undefined;
  }
  const result = {
    ...derived.result,
    manifest: { ...derived.result.manifest, inputRevision: nextRevision },
  };
  return {
    ...derived,
    result,
    sourceSignature,
    evidenceSignature,
    revisionFloor,
    delivery:
      allocationChanged || releaseChanged ? undefined : before?.delivery,
  };
}

function contentSignature(result: LocalAttributionRecord["result"]) {
  return attributionHash({
    manifest: {
      ...result.manifest,
      stamp: undefined,
      inputRevision: undefined,
    },
    rows: result.rows,
  });
}

function hasPriorSources(
  record: LocalAttributionRecord | undefined,
  snapshots: readonly CaptureSnapshot[]
) {
  return (
    record?.sourceCoverage?.every(({ key }) =>
      snapshots.some((source) => source.key === key)
    ) ?? true
  );
}

function preservesCoverage(
  derived: Pick<LocalAttributionRecord, "result" | "sourceCoverage">,
  before: LocalAttributionRecord | undefined
): boolean {
  if (!before) {
    return true;
  }
  const priorParts = before.sourceCoverage ?? [];
  return (
    derived.result.manifest.extentBytes >= before.result.manifest.extentBytes &&
    priorParts.every(({ key, consumedBytes }) =>
      derived.sourceCoverage?.some(
        (part) => part.key === key && part.consumedBytes >= consumedBytes
      )
    )
  );
}

function groupBySession(refs: readonly TranscriptFileRef[]) {
  const sessions = new Map<string, TranscriptFileRef[]>();
  for (const ref of refs) {
    const group = sessions.get(ref.externalSessionId) ?? [];
    group.push(ref);
    sessions.set(ref.externalSessionId, group);
  }
  return sessions;
}

async function captureSnapshots(
  group: readonly TranscriptFileRef[],
  rootByHarness: ReadonlyMap<string, readonly string[]>
) {
  const main = group.find(
    ({ fileKey }) => fileKey === TRANSCRIPT_MAIN_FILE_KEY
  );
  const harness = main?.sourceHarness;
  if (!(harness === Harness.Claude || harness === Harness.Codex)) {
    return undefined;
  }
  const roots = rootByHarness.get(harness);
  if (!roots) {
    return undefined;
  }
  const snapshots: CaptureSnapshot[] = [];
  for (const ref of group) {
    if (ref.sourceHarness !== harness) {
      continue;
    }
    const snapshot = await captureSnapshot(ref, harness, roots);
    if (!snapshot) {
      return undefined;
    }
    snapshots.push(snapshot);
  }
  return snapshots.sort((a, b) => a.born - b.born || a.inode - b.inode);
}

async function captureSnapshot(
  ref: TranscriptFileRef,
  harness: Harness,
  roots: readonly string[]
): Promise<CaptureSnapshot | undefined> {
  if (!isImportableSourcePath(ref.sourcePath, roots)) {
    return undefined;
  }
  const info = await stat(ref.sourcePath).catch(() => undefined);
  return info?.isFile()
    ? {
        harness,
        key: ref.fileKey,
        path: ref.sourcePath,
        bytes: info.size,
        inode: info.ino,
        mtimeMs: info.mtimeMs,
        born: info.birthtimeMs,
      }
    : undefined;
}

function hasPublication(record: LocalAttributionRecord): boolean {
  return (
    record.evidence.pushes.length > 0 || record.evidence.pullHeads.length > 0
  );
}

function evidenceForSession(
  publications: readonly [string, LocalAttributionRecord][],
  sessionId: string
) {
  return publications
    .filter(([id]) => id !== sessionId)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([id, record]) => ({ ...record.evidence, sessionId: id }));
}

function mustReplay(
  record: LocalAttributionRecord | undefined,
  sourceSignature: string,
  evidenceSignature: string
): boolean {
  return (
    !record ||
    record.sourceSignature !== sourceSignature ||
    record.result.manifest.stamp.modelVersion !==
      attributionEngineRelease.modelVersion ||
    (record.evidenceSignature !== evidenceSignature &&
      (record.hasCommitEvidence ||
        record.result.rows.some(
          (row) =>
            "recipient" in row.payload &&
            row.payload.recipient.kind === RecipientKind.Unknown
        )))
  );
}

const sessionsPerSweep = 4;

type CaptureSnapshot = {
  harness: Harness;
  key: string;
  path: string;
  bytes: number;
  inode: number;
  mtimeMs: number;
  born: number;
};

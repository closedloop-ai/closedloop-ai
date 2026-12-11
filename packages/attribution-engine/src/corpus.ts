import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  attribute,
  ownedSetupRecipients,
  type RequestAttribution,
} from "./attribution.ts";
import {
  type AwaitedChild,
  awaitedChildren,
  childFamily,
} from "./awaited-writes.ts";
import { ClaudeLineage } from "./claude-lineage.ts";
import {
  capturePublicationEvidence,
  linkCommits,
  mergePublicationEvidence,
  type ScopePushes,
  scopePushes,
} from "./commit-push-links.ts";
import { CorpusLinks } from "./corpus-links.ts";
import {
  type CaptureSource,
  captureSources,
  sourceSessionId,
} from "./corpus-sources.ts";
import { CaptureSpool } from "./corpus-spool.ts";
import { CrossSessionIndex } from "./cross-session.ts";
import type { ExternalWrite } from "./external-writes.ts";
import { familyBranches } from "./family-branch.ts";
import type { CaptureGraph } from "./graph-model.ts";
import { FlowBuilder } from "./local-graph.ts";
import { DiagnosticReason } from "./model.ts";
import type { CaptureExtent } from "./raw-lines.ts";
import { readTranscript } from "./reader.ts";
import { type Decision, Remainder, recipientKey } from "./recipient.ts";
import { requestClues } from "./request-clues.ts";
import {
  type CaptureIdentity,
  type ResultRow,
  rowCoordinates,
} from "./result-row.ts";
import type { Detector } from "./rules/detectors.ts";
import { SegmentLaunches } from "./segment-launches.ts";
import { SegmentTape } from "./segment-tape.ts";
import {
  insertStarts,
  loadStarts,
  type ProcessStart,
} from "./start-evidence.ts";

export type CorpusProgress = {
  captures: number;
  duplicateRequests: number;
  malformedLines: number;
  readFailures: number;
  requests: number;
  sources: number;
};

export type CorpusOptions = {
  detectors?: readonly Detector[];
  explainCandidates?: boolean;
  onIncomingLaunch?: (observation: IncomingLaunchObservation) => void;
  onProgress?: (progress: Readonly<CorpusProgress>) => void;
  onSourceRead?: (extent: CaptureExtent & { failed: boolean }) => void;
  outputPath?: string;
  session?: string;
  startDirectory?: string;
  externalWrites?: readonly ExternalWrite[];
};

export type IncomingLaunchObservation = {
  process: number;
  sessionId: string;
  decisions: readonly Decision[];
};

type Capture = { id: number; identity: CaptureIdentity; payer: string };

export async function* runCorpus(
  roots: readonly string[],
  options: CorpusOptions = {}
): AsyncGenerator<ResultRow, CorpusProgress> {
  const sources = await captureSources(
    roots,
    options.outputPath ? resolve(options.outputPath) : undefined
  );
  const captures = runCaptures(sources, options);
  let next = await captures.next();
  try {
    while (!next.done) {
      const { graph, identity, requests, crossEdges } = next.value;
      const coordinate = rowCoordinates(
        graph,
        identity,
        options.explainCandidates ? requestClues(graph, crossEdges) : undefined
      );
      for (const row of requests) {
        yield coordinate(row);
      }
      next = await captures.next();
    }
    if (!next.value) {
      throw new Error("Attribution run ended without progress");
    }
    return next.value;
  } finally {
    await captures.return(undefined);
  }
}

export async function* runCaptures(
  sources: readonly CaptureSource[],
  options: CorpusOptions = {},
  machineEvidence: readonly ScopePushes[] = []
) {
  const progress: CorpusProgress = {
    captures: 0,
    duplicateRequests: 0,
    malformedLines: 0,
    readFailures: 0,
    requests: 0,
    sources: sources.length,
  };
  const cache = await mkdtemp(join(tmpdir(), "attribution-corpus-"));
  const spool = new CaptureSpool(cache);
  const index = new CrossSessionIndex(join(cache, "evidence.sqlite"), {
    disposable: true,
  });
  try {
    const launches = new SegmentLaunches();
    const captures = await scan(
      sources,
      progress,
      index,
      spool,
      options,
      launches
    );
    index.seal();
    const links = new CorpusLinks(spool, index);
    const relationshipObserver = options.onIncomingLaunch
      ? new CorpusLinks(spool, index, false)
      : undefined;
    const byPayer = capturesByPayer(captures);
    const childWrites = new Map<number, AwaitedChild["writes"]>();
    const family = await childFamily(
      captures.map(({ id }) => id),
      spool
    );
    const branches = await familyBranches(
      captures.map(({ id }) => id),
      spool
    );
    const localPushes = await scopePushes(
      captures.map(({ id }) => id),
      spool
    );
    const pushes =
      localPushes &&
      mergePublicationEvidence([localPushes, ...machineEvidence]);
    const external = await outsideWrites(
      options.externalWrites,
      captures.map(({ id }) => id),
      spool
    );
    for (const { id, identity, payer } of captures) {
      if (
        options.session &&
        options.session !== identity.thread &&
        options.session !== identity.session
      ) {
        continue;
      }
      const graph = await spool.load(id);
      linkCommits(graph, id, pushes);
      const attributionOptions = {
        ...(await links.options(id)),
        awaited: await awaitedChildren(graph, family, spool, childWrites),
        familyBranch: branches?.get(id),
        externalWrites: external,
      };
      const relationships = await relationshipObserver?.options(id);
      for (const [process, decisions] of relationships?.child ?? []) {
        options.onIncomingLaunch?.({
          process,
          sessionId: identity.thread,
          decisions,
        });
      }
      const result = attribute(graph, {
        ...attributionOptions,
        ownedSetupWrites: await sidecarSetupWrites(
          graph,
          identity,
          byPayer.get(payer) ?? [],
          spool
        ),
        segmentSeed: launches.seed(
          id,
          identity,
          graph.ledger.threads,
          payerKey(graph, identity),
          new Set(
            index
              .launches(id, true)
              .filter((link) => link.childCapture === id)
              .map(({ parentCapture }) => parentCapture)
          )
        ),
      });
      const requests: RequestAttribution[] = [];
      for (const row of result.rows) {
        if (
          spool.charged(id, graph.ledger.harness, identity.thread, row.request)
        ) {
          progress.requests += 1;
          requests.push(row);
        } else {
          progress.duplicateRequests += 1;
        }
      }
      yield {
        graph,
        identity,
        requests,
        crossEdges: attributionOptions.crossEdges ?? [],
        evidence: capturePublicationEvidence(graph, id),
      };
    }
    options.onProgress?.({ ...progress });
    return finishedProgress(progress);
  } finally {
    spool.close();
    index.close();
    await rm(cache, { recursive: true });
  }
}

function capturesByPayer(captures: readonly Capture[]): Map<string, Capture[]> {
  const byPayer = new Map<string, Capture[]>();
  for (const capture of captures) {
    const group = byPayer.get(capture.payer) ?? [];
    group.push(capture);
    byPayer.set(capture.payer, group);
  }
  return byPayer;
}

async function sidecarSetupWrites(
  graph: CaptureGraph,
  identity: CaptureIdentity,
  captures: readonly Capture[],
  spool: CaptureSpool
): Promise<Decision[]> {
  if (
    identity.session !== identity.thread ||
    !graph.ledger.requests.some(({ parts }) =>
      Object.values(parts.overhead).some((units) => units > 0)
    )
  ) {
    return [];
  }
  const writes = new Map<string, Decision>();
  for (const capture of captures) {
    if (capture.identity.thread === identity.thread) {
      continue;
    }
    for (const pick of ownedSetupRecipients(await spool.load(capture.id))) {
      const key = recipientKey(pick.recipient);
      const qualified =
        pick.recipient.kind === Remainder.Unknown
          ? JSON.stringify([capture.identity.thread, key])
          : key;
      writes.set(qualified, pick);
    }
  }
  return [...writes.values()];
}

async function scan(
  sources: readonly CaptureSource[],
  progress: CorpusProgress,
  index: CrossSessionIndex,
  spool: CaptureSpool,
  options: CorpusOptions,
  launches: SegmentLaunches
): Promise<Capture[]> {
  const captures: Capture[] = [];
  const lineage = new ClaudeLineage();
  const starts = await loadStarts(options.startDirectory);
  for (const source of sources) {
    const key = `${source.harness}:${sourceSessionId(source.path, source.harness)}`;
    const graph = await scanCapture(
      source,
      progress,
      lineage,
      starts.get(key) ?? [],
      options
    );
    const identity = captureIdentity(source, graph);
    const payer = payerKey(graph, identity);
    const id = index.add(source.path, graph, payer);
    launches.observe(id, graph.segments ?? [], payer);
    await spool.store(id, graph, identity.thread);
    captures.push({ id, identity, payer });
    progress.captures += 1;
    if (progress.captures % 100 === 0) {
      options.onProgress?.({ ...progress });
    }
  }
  return captures;
}

async function scanCapture(
  source: CaptureSource,
  progress: CorpusProgress,
  lineage: ClaudeLineage,
  starts: readonly ProcessStart[],
  options: Pick<CorpusOptions, "detectors" | "onSourceRead">
): Promise<CaptureGraph> {
  const builder = new FlowBuilder(source.harness, options.detectors);
  const segmentTape = new SegmentTape();
  let extent = { consumedBytes: 0, unreadBytes: 0 };
  let failed = false;
  try {
    const records = readTranscript(source.path, {
      harness: source.harness,
      byteLimit: source.bytes,
      ...(options.onSourceRead && {
        onExtent(value) {
          extent = value;
        },
      }),
      claudeLineage: lineage,
      segmentTape,
    });
    for await (const record of insertStarts(records, starts)) {
      builder.observe(record);
    }
  } catch {
    failed = true;
    progress.readFailures += 1;
    builder.noteReadFailure();
  }
  const graph = builder.finish();
  options.onSourceRead?.({
    ...extent,
    failed:
      failed ||
      Boolean(graph.ledger.diagnostics[DiagnosticReason.TruncatedCompression]),
  });
  graph.segments = segmentTape.finish();
  progress.malformedLines +=
    (graph.ledger.diagnostics.malformed_json ?? 0) +
    (graph.ledger.diagnostics.malformed_record ?? 0);
  return graph;
}

function payerKey(graph: CaptureGraph, identity: CaptureIdentity): string {
  return JSON.stringify([graph.ledger.harness, identity.session]);
}

function captureIdentity(
  source: CaptureSource,
  graph: CaptureGraph
): CaptureIdentity {
  const first = graph.ledger.threads[0];
  const short = sourceSessionId(source.path, source.harness);
  const thread = short.startsWith("agent-") ? short : (first?.id ?? short);
  return {
    basename: basename(source.path),
    session: first?.sessionId ?? thread,
    thread,
  };
}

async function outsideWrites(
  writes: readonly ExternalWrite[] | undefined,
  captures: readonly number[],
  spool: CaptureSpool
): Promise<ExternalWrite[] | undefined> {
  if (!writes?.length) {
    return;
  }
  const own = new Set<string>();
  for (const capture of captures) {
    for (const thread of (await spool.load(capture)).ledger.threads) {
      own.add(thread.id);
    }
  }
  return writes.filter(({ session }) => !own.has(session));
}

function finishedProgress(
  progress: CorpusProgress
): CorpusProgress | undefined {
  return progress;
}

import { attribute } from "./attribution.ts";
import {
  capturePublicationEvidence,
  linkCommits,
  mergePublicationEvidence,
  type ScopePushes,
} from "./commit-push-links.ts";
import { runCaptures } from "./corpus.ts";
import type { CaptureSource } from "./corpus-sources.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import type { ExternalWrite } from "./external-writes.ts";
import type { CaptureGraph } from "./graph-model.ts";
import { mergeUnits } from "./ledger-math.ts";
import { FlowBuilder } from "./local-graph.ts";
import {
  DiagnosticReason,
  type Harness,
  type TranscriptRecord,
  type Units,
} from "./model.ts";
import { rawLines } from "./raw-lines.ts";
import { readLines } from "./reader.ts";
import { attributionEngineRelease } from "./release.ts";
import { type SegmentEvent, SegmentKind } from "./segment-events.ts";
import { SegmentTape } from "./segment-tape.ts";
import { totalsByDay } from "./usage-breakdown.ts";

export type AttributionSessionInput = {
  harness: Harness;
  lines: AsyncIterable<string> | Iterable<string>;
  machineEvidence?: readonly AttributionPublicationEvidence[];
};

export type AttributionPublicationEvidence = {
  pushes: ScopePushes["pushes"];
  pullHeads: readonly string[];
};

export function deriveAttributionSession({
  harness,
  lines,
  machineEvidence = [],
}: AttributionSessionInput) {
  const tape = new SegmentTape();
  return derive(
    harness,
    tape,
    readLines(lines, { harness, segmentTape: tape }),
    machineEvidence
  );
}

export async function deriveAttributionFiles(input: {
  sources: readonly CaptureSource[];
  machineEvidence: readonly (AttributionPublicationEvidence & {
    sessionId?: string;
  })[];
}) {
  const rows: AttributionSession["result"]["rows"] = [];
  const totals: Units = {};
  const diagnostics: AttributionSession["diagnostics"] = {};
  const events: AttributionLocalEvent[] = [];
  const evidence: ScopePushes[] = [];
  const coverage: SourceCoverage[] = [];
  for await (const capture of runCaptures(
    input.sources,
    {
      externalWrites: machineWrites(input.machineEvidence),
      onSourceRead: (extent) => coverage.push(extent),
    },
    scopesOutsideSession(input.machineEvidence)
  )) {
    events.push(...localEvents(capture.graph));
    evidence.push(capture.evidence);
    for (const row of capture.requests) {
      mergeUnits(totals, row.request.units);
      rows.push({
        ...row,
        request: {
          ...row.request,
          id: JSON.stringify([capture.identity.thread, row.request.id]),
        },
      });
    }
    const sourceDiagnostics = capture.graph.ledger.diagnostics;
    for (const reason of Object.values(DiagnosticReason)) {
      const count = sourceDiagnostics[reason];
      if (count !== undefined) {
        diagnostics[reason] = (diagnostics[reason] ?? 0) + count;
      }
    }
  }
  const merged = mergePublicationEvidence(evidence);
  return {
    release: attributionEngineRelease,
    result: { rows, totals, dailyTotals: totalsByDay(rows) },
    evidence: { pushes: merged.pushes, pullHeads: [...merged.pullHeads] },
    events,
    hasCommitEvidence: events.some(
      ({ kind }) => kind === SegmentKind.BranchCommit
    ),
    diagnostics,
    coverage,
  };
}

function scopesOutsideSession(
  machineEvidence: readonly AttributionPublicationEvidence[]
) {
  return machineEvidence.map(({ pushes, pullHeads }, index) => ({
    pushes: pushes.map((push) => ({ ...push, capture: -(index + 1) })),
    pullHeads: new Set(pullHeads),
  }));
}

function machineWrites(
  evidence: readonly (AttributionPublicationEvidence & { sessionId?: string })[]
): ExternalWrite[] {
  return evidence.flatMap(({ pushes, sessionId }) => {
    if (!sessionId) {
      return [];
    }
    return pushes.flatMap(
      ({ worktree, branch, repo, time, publishedObject }) =>
        worktree &&
        repo &&
        time !== undefined &&
        Number.isFinite(time) &&
        !publishedObject
          ? [
              {
                branch: { kind: ArtifactKind.Branch, id: branch, repo },
                worktree,
                time: new Date(time).toISOString(),
                session: sessionId,
              },
            ]
          : []
    );
  });
}

async function derive(
  harness: Harness,
  segmentTape: SegmentTape,
  records: AsyncIterable<TranscriptRecord>,
  machineEvidence: readonly AttributionPublicationEvidence[]
) {
  const builder = new FlowBuilder(harness);
  for await (const record of records) {
    builder.observe(record);
  }
  const graph = builder.finish();
  graph.segments = segmentTape.finish();

  const observed = capturePublicationEvidence(graph, ownCapture);
  const other = scopesOutsideSession(machineEvidence);
  linkCommits(
    graph,
    ownCapture,
    mergePublicationEvidence([observed, ...other])
  );

  const events = localEvents(graph);
  return {
    release: attributionEngineRelease,
    result: attribute(graph),
    evidence: {
      pushes: observed.pushes,
      pullHeads: [...observed.pullHeads],
    } satisfies AttributionPublicationEvidence,
    events,
    hasCommitEvidence: events.some(
      ({ kind }) => kind === SegmentKind.BranchCommit
    ),
    diagnostics: graph.ledger.diagnostics,
  };
}

export type AttributionSession = Awaited<
  ReturnType<typeof deriveAttributionSession>
>;

const ownCapture = 0;
const localEventKinds = new Set<SegmentEvent["kind"]>([
  SegmentKind.BranchCommit,
  SegmentKind.BranchPublication,
  SegmentKind.BranchSwitch,
  SegmentKind.Checkout,
  SegmentKind.PullCheckout,
  SegmentKind.PullCreate,
  SegmentKind.PullHead,
  SegmentKind.PullRead,
]);

type AttributionLocalEvent =
  | SegmentEvent
  | {
      kind: (typeof GitCreation)[keyof typeof GitCreation];
      line: number;
      targets: string[];
      cwd?: string;
    };

const GitCreation = {
  Branch: "branch_create",
  Worktree: "worktree_create",
} as const;

function localEvents(graph: CaptureGraph): AttributionLocalEvent[] {
  const events: AttributionLocalEvent[] =
    graph.segments?.filter(({ kind }) => localEventKinds.has(kind)) ?? [];
  for (const node of graph.nodes) {
    const creation = node.recordedGitCreation;
    const line = node.resultLine ?? node.line;
    if (creation?.branch) {
      events.push({
        kind: GitCreation.Branch,
        line,
        targets: [creation.branch],
        cwd: node.cwd,
      });
    }
    if (creation?.worktree) {
      events.push({
        kind: GitCreation.Worktree,
        line,
        targets: [creation.worktree.branch],
        cwd: creation.worktree.path,
      });
    }
  }
  return events.sort((a, b) => a.line - b.line);
}

type SourceCoverage = {
  consumedBytes: number;
  unreadBytes: number;
  failed: boolean;
};

export async function firstAttributionRecord(path: string) {
  for await (const line of rawLines(path)) {
    if (line.trim()) {
      return line;
    }
  }
}

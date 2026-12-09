import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import { type CaptureGraph, type Node, NodeKind } from "./graph-model.ts";
import { processAtLine } from "./ledger.ts";
import {
  isPrompt,
  PromptTrait,
  type SegmentEvent,
  SegmentKind,
  segmentArtifact,
  segmentLowerBound,
} from "./segment-events.ts";

type Assignment = {
  line: number;
  artifacts: readonly Artifact[];
  branch?: { artifact: Artifact; cwd: string };
  continues?: boolean;
  bareCommit?: boolean;
  planOnly?: boolean;
  scheduled?: true;
  followupPlan?: string;
  output?: Node["assignedOutput"];
};

type Anchor = { line: number; task: Task };

export type Task = {
  assignment?: Assignment;
  fence: number;
  process: number;
  end?: number;
  finalLine?: number;
  closedBeforeCommit?: true;
};

export class TaskOwnership {
  private readonly anchors = new Map<number, Anchor[]>();
  private readonly fallback = new Map<string, Task>();
  private readonly gaps: readonly { line: number }[];
  private readonly threads: CaptureGraph["ledger"]["threads"];

  constructor(graph: CaptureGraph) {
    this.threads = graph.ledger.threads;
    this.gaps = (graph.gapLines ?? []).map((line) => ({ line }));
    const events = assignments(graph);
    let cursor = 0;
    for (const node of graph.nodes) {
      while ((events[cursor]?.line ?? Number.POSITIVE_INFINITY) <= node.line) {
        const assignment = events[cursor++];
        if (assignment) {
          this.observePrompt(assignment);
        }
      }
      if (node.answerFinal) {
        const task = this.at(node.line);
        task.finalLine ??= node.line;
      }
    }
    for (const assignment of events.slice(cursor)) {
      this.observePrompt(assignment);
    }
  }

  at(line: number): Task {
    const process = processAtLine(this.threads, line);
    const fence = segmentLowerBound(this.gaps, line + 1);
    const anchors = this.anchors.get(process) ?? [];
    const index = segmentLowerBound(anchors, line + 1) - 1;
    const previous = anchors[index]?.task;
    if (previous?.fence === fence) {
      return previous;
    }
    const key = `${process}:${fence}`;
    const fallback = this.fallback.get(key) ?? { fence, process };
    this.fallback.set(key, fallback);
    return fallback;
  }

  sameFence(left: number, right: number): boolean {
    const a = this.at(left);
    const b = this.at(right);
    return a.process === b.process && a.fence === b.fence;
  }

  private observePrompt(assignment: Assignment): void {
    const previous = this.at(assignment.line);
    if (assignment.continues && previous.assignment && !previous.finalLine) {
      return;
    }
    const { fence, process } = previous;
    previous.end = assignment.line;
    if (assignment.bareCommit && previous.finalLine) {
      previous.closedBeforeCommit = true;
    }
    const existing = this.anchors.get(process) ?? [];
    existing.push({
      line: assignment.line,
      task: { assignment, fence, process },
    });
    this.anchors.set(process, existing);
  }
}

function assignments(graph: CaptureGraph): Assignment[] {
  const prompts = graph.nodes.filter(({ kind }) => kind === NodeKind.Prompt);
  const assignments = new Map<number, Assignment>(
    prompts.map((node) => [
      node.line,
      {
        line: node.line,
        artifacts: node.evidence.artifacts,
        branch: node.commissionedBranch,
        continues: node.continuesTask === true,
        bareCommit: node.bareCommit,
        output: node.assignedOutput,
        followupPlan: node.followupPlan,
      },
    ])
  );
  for (const event of graph.segments ?? []) {
    if (isPrompt(event)) {
      const cursor = segmentLowerBound(prompts, event.line);
      const nearby = prompts[cursor];
      const line =
        nearby && nearby.line - event.line <= 2 ? nearby.line : event.line;
      const known = assignments.get(line);
      const targets = event.targets
        .filter((id) => !numeric.test(id))
        .map(segmentArtifact);
      assignments.set(line, {
        line,
        artifacts: [
          ...new Map(
            [...(known?.artifacts ?? []), ...targets].map((artifact) => [
              artifactKey(artifact),
              artifact,
            ])
          ).values(),
        ],
        branch: known?.branch,
        bareCommit: known?.bareCommit,
        output: known?.output,
        followupPlan: known?.followupPlan ?? event.followupPlan,
        continues: known?.continues ?? event.kind === SegmentKind.Follow,
        planOnly: event.traits?.includes(PromptTrait.PlanOnly),
      });
    } else {
      recordNativeAssignment(event, assignments);
    }
  }
  return [...assignments.values()].sort((a, b) => a.line - b.line);
}

function recordNativeAssignment(
  event: SegmentEvent,
  assignments: Map<number, Assignment>
): void {
  const [id] = event.targets;
  if (!id) {
    return;
  }
  if (
    event.kind === SegmentKind.ScheduledBranch &&
    event.verified &&
    event.detail
  ) {
    assignments.set(event.line, {
      line: event.line,
      artifacts: [{ kind: ArtifactKind.Branch, id }],
      scheduled: true,
    });
  } else if (event.kind === SegmentKind.BranchCommit && !event.verified) {
    const { callTurn: line, cwd } = event;
    if (line && cwd && !assignments.has(line)) {
      const artifact = { kind: ArtifactKind.Branch, id };
      assignments.set(line, {
        line,
        artifacts: [artifact],
        branch: { artifact, cwd },
      });
    }
  }
}

const numeric = /^\d+$/;

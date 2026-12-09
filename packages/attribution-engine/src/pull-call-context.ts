import { EffectVerdict } from "./effects.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { type Node, Operation } from "./graph-model.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import {
  batchViewIdentity,
  type PullEvidence,
  pullSnapshotSource,
  pullTargets,
  viewIdentity,
} from "./pull-identity.ts";
import { str } from "./transcript-fields.ts";

export function reconcilePullTarget(
  node: Node,
  evidence: PullEvidence,
  result: ResultRecord
): void {
  if (evidence.pulls.some(({ conflicting }) => conflicting)) {
    node.effectVerdict = EffectVerdict.Conflict;
    return;
  }
  if (evidence.structuredBatch) {
    const batch = batchViewIdentity(evidence, result);
    if (batch?.length) {
      node.pullTargets = pullTargets(evidence, batch);
    } else if (batch) {
      node.effectVerdict = EffectVerdict.Conflict;
    }
    return;
  }
  if (!(evidence.structuredView && node.target)) {
    return;
  }
  const observed = viewIdentity(result);
  if (observed === undefined) {
    return;
  }
  const [target] = observed;
  if (
    !target ||
    observed.some(
      ({ id, repo }) =>
        id !== node.target?.id ||
        repo !== target.repo ||
        (node.target.repo && repo !== node.target.repo)
    )
  ) {
    node.effectVerdict = EffectVerdict.Conflict;
    return;
  }
  node.target = target;
}

export function backgroundPullSource(
  record: CallRecord,
  node: Node
): Node["target"] {
  const command = str(record.args.command ?? record.args.cmd);
  const target = node.target;
  if (
    record.args.run_in_background === true &&
    node.operation === Operation.Lookup &&
    target?.kind === ArtifactKind.PullRequest &&
    target.repo &&
    command &&
    pullSnapshotSource(command, target)
  ) {
    return target;
  }
}

export function pullMonitorTask(record: CallRecord): string | undefined {
  if (record.name.toLowerCase() === "taskstop") {
    return str(record.args.task_id);
  }
}

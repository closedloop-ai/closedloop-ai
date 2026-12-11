import { verifiedWrites } from "./awaited-writes.ts";
import type { CaptureSpool } from "./corpus-spool.ts";
import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import type { CaptureGraph } from "./graph-model.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import { Basis, type Decision, decided, Reason } from "./recipient.ts";

export type FamilyBranch = { branch: Artifact; last: string };

export async function familyBranches(
  captures: readonly number[],
  spool: CaptureSpool
): Promise<Map<number, FamilyBranch> | undefined> {
  if (!receiptFeatures.familyBranch) {
    return;
  }
  const parentOf = new Map<number, string | undefined>();
  const captureOf = new Map<string, number>();
  const written = new Map<number, CaptureBranches>();
  for (const capture of captures) {
    const graph = await spool.load(capture);
    for (const thread of graph.ledger.threads) {
      captureOf.set(thread.id, capture);
    }
    parentOf.set(capture, graph.ledger.threads[0]?.parentId);
    written.set(capture, captureBranches(graph));
  }
  const root = (capture: number): number => {
    const seen = new Set<number>();
    let current = capture;
    let next: number | undefined = capture;
    while (next !== undefined && !seen.has(next)) {
      current = next;
      seen.add(current);
      const parent = parentOf.get(current);
      next = parent === undefined ? undefined : captureOf.get(parent);
    }
    return current;
  };
  const families = new Map<number, CaptureBranches>();
  for (const capture of captures) {
    families.set(
      root(capture),
      mergeBranches(families.get(root(capture)), written.get(capture))
    );
  }
  const result = new Map<number, FamilyBranch>();
  for (const capture of captures) {
    const family = families.get(root(capture));
    const only = family && singleBranch([...family.branches.values()]);
    if (only && family.last) {
      result.set(capture, { branch: only, last: family.last });
    }
  }
  return result;
}

export function familyPaid(
  decisions: readonly Decision[],
  family: FamilyBranch | undefined,
  time: string | undefined
): Decision[] {
  const branch =
    family &&
    (!receiptFeatures.familyBeforeLast ||
      (time !== undefined && time <= family.last))
      ? family.branch
      : undefined;
  return decisions.map((decision) =>
    branch &&
    decision.reason === Reason.MissingLaunch &&
    !("id" in decision.recipient)
      ? {
          ...decided(branch, Basis.Trace, Reason.WorkspaceWrite),
          weight: decision.weight,
        }
      : decision
  );
}

type CaptureBranches = { branches: Map<string, Artifact>; last?: string };

function captureBranches(graph: CaptureGraph): CaptureBranches {
  const branches = new Map<string, Artifact>();
  let last: string | undefined;
  for (const { artifact, time } of verifiedWrites(graph)) {
    if (artifact.kind === ArtifactKind.Branch) {
      branches.set(artifactKey(artifact), artifact);
      last = !last || time > last ? time : last;
    }
  }
  return { branches, last };
}

function mergeBranches(
  into: CaptureBranches | undefined,
  from: CaptureBranches | undefined
): CaptureBranches {
  const branches = new Map([
    ...(into?.branches ?? []),
    ...(from?.branches ?? []),
  ]);
  const times = [into?.last, from?.last].filter(
    (time): time is string => time !== undefined
  );
  return { branches, last: times.sort().at(-1) };
}

function singleBranch(written: readonly Artifact[]): Artifact | undefined {
  const [only, ...rest] = written.filter(
    (artifact) =>
      artifact.repo ||
      !written.some((other) => other.repo && other.id === artifact.id)
  );
  return rest.length ? undefined : only;
}

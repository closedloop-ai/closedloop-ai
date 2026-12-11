import { sep } from "node:path";
import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import type { Node } from "./graph-model.ts";

export function clearlyFor(
  call: Node | undefined,
  calls: readonly Node[],
  branch: Artifact,
  directories: readonly string[],
  close: number,
  workdirReads = false,
  extraPaths: readonly string[] = []
): boolean {
  if (!call) {
    return false;
  }
  const tied = tiedObjects(calls, branch, close);
  const target = call.target;
  const inside = (path: string) =>
    directories.some(
      (directory) => path === directory || path.startsWith(directory + sep)
    );
  const checks = [
    ...(workdirReads && typeof call.workdir === "string"
      ? [inside(call.workdir)]
      : []),
    ...(target
      ? [
          target.kind === ArtifactKind.PullRequest &&
            tied.pulls.has(artifactKey(target)),
        ]
      : []),
    ...(call.namedRuns ?? []).map((run) => tied.runs.has(run)),
    ...(call.namedCommits ?? []).map((commit) =>
      [...tied.shas].some((sha) => sha.startsWith(commit))
    ),
    ...call.evidence.paths.map(inside),
    ...extraPaths.map(inside),
  ];
  return checks.length > 0 && checks.every(Boolean);
}

export function noForeignRead(
  call: Node | undefined,
  calls: readonly Node[],
  branch: Artifact,
  directories: readonly string[],
  close: number,
  extraPaths: readonly string[] = [],
  pathsCount = true
): boolean {
  if (!call) {
    return true;
  }
  const tied = tiedObjects(calls, branch, close);
  const inside = (path: string) =>
    directories.some(
      (directory) => path === directory || path.startsWith(directory + sep)
    );
  const target = call.target;
  return !(
    (typeof call.workdir === "string" && !inside(call.workdir)) ||
    (target?.kind === ArtifactKind.PullRequest &&
      !tied.pulls.has(artifactKey(target))) ||
    (call.namedRuns ?? []).some((run) => !tied.runs.has(run)) ||
    (call.namedCommits ?? []).some(
      (commit) => ![...tied.shas].some((sha) => sha.startsWith(commit))
    ) ||
    (pathsCount &&
      [...call.evidence.paths, ...extraPaths].some((path) => !inside(path)))
  );
}

export function tiedObjects(
  calls: readonly Node[],
  branch: Artifact,
  close: number
) {
  const seen = calls.filter((call) => (call.resultLine ?? call.line) <= close);
  const heads = seen.flatMap(({ pullHeads }) =>
    (pullHeads ?? []).filter((head) => head.branch === branch.id)
  );
  const pulls = new Set(heads.map((head) => artifactKey(head.pull)));
  const reads = seen.filter(
    ({ target }) =>
      target?.kind === ArtifactKind.PullRequest &&
      pulls.has(artifactKey(target))
  );
  return {
    pulls,
    numbers: new Set(heads.map((head) => head.pull.id)),
    runs: new Set(reads.flatMap(({ printedRuns }) => printedRuns ?? [])),
    shas: new Set(reads.flatMap(({ printedShas }) => printedShas ?? [])),
  };
}

export function namesBranch(
  call: Node | undefined,
  calls: readonly Node[],
  branch: Artifact,
  close: number
): boolean {
  if (!call) {
    return false;
  }
  const tied = tiedObjects(calls, branch, close);
  const target = call.target;
  return Boolean(
    (target?.kind === ArtifactKind.Branch && target.id === branch.id) ||
      call.printedBranch === branch.id ||
      (target?.kind === ArtifactKind.PullRequest &&
        tied.pulls.has(artifactKey(target))) ||
      (call.namedCommits ?? []).some((commit) =>
        [...tied.shas].some((sha) => sha.startsWith(commit))
      )
  );
}

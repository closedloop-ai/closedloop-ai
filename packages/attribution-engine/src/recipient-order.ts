import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import type { CaptureGraph } from "./graph-model.ts";
import { isPrompt, SegmentKind, segmentArtifact } from "./segment-events.ts";

export function firstRecipientAppearance(
  graph: CaptureGraph,
  heads: ReadonlyMap<string, Artifact | null>
): Map<string, number> {
  const first = new Map<string, { line: number; encounter: number }>();
  let encounter = 0;
  const observe = (artifact: Artifact | undefined, line: number) => {
    if (!artifact) {
      return;
    }
    const key = artifactKey(artifact);
    const prior = first.get(key);
    if (!prior || line < prior.line) {
      first.set(key, { line, encounter });
      encounter += 1;
    }
    if (artifact.kind === ArtifactKind.PullRequest) {
      observe(heads.get(key) ?? undefined, line);
    }
  };
  for (const node of graph.nodes) {
    for (const item of [
      ...node.evidence.artifacts,
      node.target,
      node.branch,
      ...(node.pullTargets ?? []),
    ]) {
      observe(item, node.line);
    }
    for (const item of node.produces.artifacts) {
      observe(item, node.resultLine ?? node.line);
    }
    observe(node.effect, node.effectLine ?? node.resultLine ?? node.line);
  }
  for (const event of graph.segments ?? []) {
    if (isPrompt(event) || event.kind === SegmentKind.Checkout) {
      for (const target of event.targets) {
        observe(segmentArtifact(target), event.line);
      }
    }
  }
  const ordered = [...first.entries()].sort(
    ([, left], [, right]) =>
      left.line - right.line || left.encounter - right.encounter
  );
  return new Map(ordered.map(([name], index) => [name, index]));
}

import { ArtifactKind, artifactKey } from "./evidence-terms.ts";
import { FingerprintRole } from "./fingerprints.ts";
import { type Node, NodeKind, Operation } from "./graph-model.ts";

export class PlanMaterialUse {
  private readonly files = new Map<string, Node[]>();

  observe(node: Node): void {
    if (
      node.kind !== NodeKind.Call ||
      (node.operation !== Operation.Read && node.operation !== Operation.Edit)
    ) {
      return;
    }
    for (const path of node.evidence.paths) {
      const entries = this.files.get(path) ?? [];
      entries.push(node);
      this.files.set(path, entries);
    }
  }

  uses(
    source: Node,
    path: string,
    upload: Node,
    sameTask: (line: number) => boolean
  ): boolean {
    const observed = source.resultLine;
    if (
      source.failed ||
      observed === undefined ||
      observed >= upload.line ||
      (source.operation === Operation.Shell && !source.produces.paths.length)
    ) {
      return false;
    }
    const captured = new Set(source.produces.names);
    const terms = source.evidence.names.filter(
      (name) => name.length >= 20 && captured.has(name)
    );
    const file = this.files.get(path);
    if (!(terms.length && file)) {
      return false;
    }
    const read = file.findLast(
      (node) =>
        node.operation === Operation.Read &&
        !node.failed &&
        node.line > observed &&
        node.resultLine !== undefined &&
        node.resultLine < upload.line &&
        sameTask(node.line)
    );
    if (!read) {
      return false;
    }
    const edits = file.filter(
      (node) =>
        node.operation === Operation.Edit &&
        node.line > read.line &&
        node.line < upload.line
    );
    return terms.some(
      (term) =>
        read.produces.names.includes(term) &&
        edits.every((node) => !node.evidence.names.includes(term))
    );
  }
}

export function reusesDocument(source: Node, sink: Node): boolean {
  const target = source.target;
  if (
    source.operation !== Operation.Lookup ||
    target?.kind !== ArtifactKind.Document ||
    source.failed ||
    source.resultLine === undefined ||
    source.resultLine >= sink.line ||
    sink.operation !== Operation.Mutate ||
    sink.statusWrite ||
    !sink.evidence.artifacts.some(
      (artifact) => artifactKey(artifact) === artifactKey(target)
    )
  ) {
    return false;
  }
  const cited = new Set(source.produces.paths);
  if (sink.evidence.paths.filter((path) => cited.has(path)).length >= 2) {
    return true;
  }
  const windows = new Set(
    source.fingerprints
      ?.filter(({ role }) => role === FingerprintRole.Prior)
      .flatMap(({ windows }) =>
        windows.filter(({ bytes }) => bytes >= 140).map(({ hash }) => hash)
      )
  );
  return Boolean(
    sink.fingerprints?.some(
      ({ role, windows: submitted }) =>
        role === FingerprintRole.Sink &&
        submitted.some(({ hash }) => windows.has(hash))
    )
  );
}

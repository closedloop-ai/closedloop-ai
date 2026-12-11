import { DocumentApiAction } from "./document-api-call.ts";
import { type EffectIntent, EffectVerdict } from "./effects.ts";
import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import type { Node } from "./graph-model.ts";
import type { ArtifactState, Observed } from "./write-result.ts";

type Candidate = {
  node: Node;
  target: Artifact;
  submitted: string;
  priorVersion: number;
  acknowledgedVersion?: number;
  origin?: string;
};

export class DeferredDocumentWrites {
  private readonly candidates = new Map<string, Candidate>();
  private readonly latest = new Map<string, number>();

  begin(node: Node, intent: EffectIntent): void {
    if (intent.identity) {
      this.latest.set(intent.identity, node.index);
      this.candidates.delete(intent.identity);
    }
    if (node.target) {
      const target = artifactKey(node.target);
      for (const [identity, candidate] of this.candidates) {
        if (artifactKey(candidate.target) === target) {
          this.latest.set(identity, node.index);
          this.candidates.delete(identity);
        }
      }
    }
  }

  clear(): void {
    this.candidates.clear();
    this.latest.clear();
  }

  acknowledge(
    node: Node,
    target: Artifact,
    intent: EffectIntent,
    observed: Observed,
    prior: ArtifactState | undefined
  ): void {
    const identity = intent.identity;
    const submitted = intent.materialHash;
    const version = observed.state.version;
    const api = intent.documentApi;
    if (
      target.kind !== ArtifactKind.Document ||
      !identity ||
      identity !== observed.identity ||
      !submitted ||
      prior?.version === undefined ||
      !prior.materialHash ||
      prior.materialHash === submitted ||
      this.latest.get(identity) !== node.index ||
      node.effectVerdict !== EffectVerdict.Unverified ||
      !acknowledged(observed, prior.version, api?.action)
    ) {
      return;
    }
    this.candidates.set(identity, {
      node,
      target,
      submitted,
      priorVersion: prior.version,
      acknowledgedVersion: version,
      origin: api?.origin,
    });
  }

  readBack(
    node: Node,
    read: EffectIntent | undefined,
    observed: Observed
  ): void {
    const identity = observed.identity;
    if (!identity || read?.identity !== identity || !observed.target) {
      return;
    }
    const pending = this.candidates.get(identity);
    const version = observed.state.version;
    if (
      !pending ||
      pending.node.effectVerdict !== EffectVerdict.Unverified ||
      artifactKey(observed.target) !== artifactKey(pending.target) ||
      (pending.origin &&
        read.documentApi &&
        pending.origin !== read.documentApi.origin) ||
      version === undefined
    ) {
      return;
    }
    if (version <= pending.priorVersion) {
      return;
    }
    this.candidates.delete(identity);
    if (
      (pending.acknowledgedVersion === undefined ||
        version === pending.acknowledgedVersion) &&
      observed.state.materialHash === pending.submitted &&
      node.resultLine !== undefined
    ) {
      pending.node.effect = pending.target;
      pending.node.effectLine = node.resultLine;
      pending.node.effectVerdict = EffectVerdict.Verified;
    }
  }
}

function acknowledged(
  observed: Observed,
  before: number,
  apiAction: DocumentApiAction | undefined
): boolean {
  if (
    observed.rows.some(
      (row) =>
        row.success === false || row.changed === false || Boolean(row.error)
    )
  ) {
    return false;
  }
  if (apiAction === DocumentApiAction.Version) {
    return (
      observed.state.version !== undefined && observed.state.version > before
    );
  }
  return (
    observed.rows.some((row) => row.success === true) &&
    (observed.state.version === undefined || observed.state.version > before)
  );
}

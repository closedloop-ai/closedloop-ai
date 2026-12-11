import { type EffectIntent, EffectVerdict } from "./effects.ts";
import { type Artifact, artifactKey } from "./evidence-terms.ts";
import type { Node } from "./graph-model.ts";
import type { ArtifactState } from "./write-result.ts";

type Pending = { target: Artifact; writer: Node; observed: ArtifactState };

export class StatusReadbacks {
  private readonly pending = new Map<string, Pending>();

  clear(): void {
    this.pending.clear();
  }

  begin(target: Artifact | undefined): void {
    if (target) {
      this.pending.delete(artifactKey(target));
    }
  }

  remember(
    writer: Node,
    target: Artifact,
    actual: ArtifactState,
    before?: ArtifactState,
    intent?: EffectIntent
  ): void {
    if (
      writer.statusWrite &&
      writer.effectVerdict === EffectVerdict.Noop &&
      writer.resultLine !== undefined &&
      actual.identity &&
      before?.identity === actual.identity &&
      actual.version !== undefined &&
      actual.version === before.version &&
      intent?.previousStatus &&
      intent.previousStatus === before.status &&
      actual.status === intent.status &&
      actual.status !== before.status &&
      newer(actual.updatedAt, before.updatedAt)
    ) {
      this.pending.set(artifactKey(target), {
        target,
        writer,
        observed: actual,
      });
    }
  }

  confirm(read: Node, target: Artifact, returned: ArtifactState): void {
    const key = artifactKey(target);
    const pending = this.pending.get(key);
    if (
      !pending ||
      read.resultLine === undefined ||
      read.line <= (pending.writer.resultLine ?? Number.POSITIVE_INFINITY)
    ) {
      return;
    }
    this.pending.delete(key);
    const { writer, observed } = pending;
    if (
      writer.effectVerdict === EffectVerdict.Noop &&
      returned.identity === observed.identity &&
      returned.status === observed.status &&
      returned.version === observed.version &&
      returned.updatedAt === observed.updatedAt
    ) {
      writer.effect = pending.target;
      writer.effectIdentity = observed.identity;
      writer.effectLine = read.resultLine;
      writer.effectVerdict = EffectVerdict.Verified;
    }
  }
}

function newer(next?: string, previous?: string): boolean {
  return !!next && !!previous && Date.parse(next) > Date.parse(previous);
}

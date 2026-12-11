import { DeferredDocumentWrites } from "./deferred-document-writes.ts";
import {
  DocumentApiAction,
  type DocumentApiCall,
} from "./document-api-call.ts";
import {
  checkReceipt,
  effectClaims,
  operationKind,
  ReceiptVerdict,
} from "./effect-receipts.ts";
import {
  type Artifact,
  ArtifactKind,
  artifactKey,
  directObjectNames,
  terms,
} from "./evidence-terms.ts";
import { materialDigest } from "./fingerprints.ts";
import { type Node, Operation } from "./graph-model.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import { isTypedReview, reviewReceipt } from "./review-evidence.ts";
import { StatusReadbacks } from "./status-readbacks.ts";
import { pullCreation, resultPayload } from "./tool-evidence.ts";
import { object, str } from "./transcript-fields.ts";
import {
  type ArtifactState,
  hashBody,
  type MutationEvidence,
  mutationEvidence,
  type Observed,
  writeIdentity,
} from "./write-result.ts";

export const EffectVerdict = {
  Verified: "verified",
  Conflict: "conflict",
  Noop: "no_op",
  Unverified: "unverified",
} as const;
export type EffectVerdict = (typeof EffectVerdict)[keyof typeof EffectVerdict];

export type EffectIntent = {
  bodyHash?: string;
  claims?: ReturnType<typeof effectClaims>;
  dryRun: boolean;
  identity?: string;
  deleteIntent?: true;
  documentApi?: Omit<DocumentApiCall, "content">;
  materialHash?: string;
  previousStatus?: string;
  pullCreation?: ReturnType<typeof pullCreation>;
  status?: string;
  submittedObjectNames?: string[];
  submittedNames?: string[];
};

export function effectIntent(
  record: CallRecord,
  api?: DocumentApiCall
): EffectIntent {
  const body = api?.content ?? writeBody(record.args);
  const kind = operationKind(record.name);
  const deleteIntent =
    api?.action === DocumentApiAction.Delete ||
    kind === DocumentApiAction.Delete;
  const command = str(record.args.command ?? record.args.cmd) ?? "";
  const typedClaims = kind ? effectClaims(record.args) : undefined;
  return {
    bodyHash: hashBody(body),
    materialHash:
      api?.action === DocumentApiAction.Version || kind === "updateFields"
        ? materialDigest(body)
        : undefined,
    documentApi: api && {
      action: api.action,
      identifier: api.identifier,
      origin: api.origin,
    },
    claims:
      api?.action === DocumentApiAction.Delete
        ? effectClaims({ targetArtifactId: api.identifier })
        : typedClaims,
    deleteIntent: deleteIntent ? true : undefined,
    dryRun:
      record.args.dry_run === true ||
      record.args.dryRun === true ||
      dryRun.test(command),
    identity: writeIdentity(api ? { id: api.identifier } : record.args),
    previousStatus: str(
      record.args.expectedStatus ?? record.args.expected_status
    ),
    pullCreation: pullCreation(command),
    status: str(record.args.status),
    submittedObjectNames:
      kind === "create" && body ? directObjectNames(body) : undefined,
    submittedNames: kind === "create" ? terms(body ?? "").names : undefined,
  };
}

export function writeBody(args: Record<string, unknown>): string | undefined {
  return (
    str(
      args.content ??
        args.new_string ??
        args.newString ??
        args.text ??
        args.patch ??
        args.body
    ) ?? str(object(args.document).content)
  );
}

export class EffectTracker {
  private readonly statusReadbacks = new StatusReadbacks();
  private readonly deferredDocuments = new DeferredDocumentWrites();
  private readonly states = new Map<string, ArtifactState>();
  private readonly aliases = new Map<string, Artifact>();

  begin(node: Node, intent: EffectIntent): void {
    if (node.operation === Operation.Mutate) {
      this.statusReadbacks.begin(node.target);
      this.deferredDocuments.begin(node, intent);
    }
  }

  noteGap(): void {
    this.deferredDocuments.clear();
    this.statusReadbacks.clear();
  }

  resetStatusReadbacks(): void {
    this.statusReadbacks.clear();
  }

  observe(
    node: Node,
    result: ResultRecord,
    intent: EffectIntent | undefined
  ): void {
    if (node.operation === Operation.Review) {
      if (!(node.failed || intent?.dryRun)) {
        this.review(node, result);
      }
      return;
    }
    if (
      node.operation !== Operation.Mutate &&
      node.operation !== Operation.Lookup
    ) {
      return;
    }
    this.applyObservation(node, mutationEvidence(result, intent), intent);
  }

  applyObservation(
    node: Node,
    evidence: MutationEvidence,
    intent: EffectIntent | undefined
  ): void {
    const { observed } = evidence;
    const negative =
      node.failed === true || intent?.dryRun === true || evidence.plainNoop;
    const receipt = node.tool
      ? checkReceipt(
          node.tool,
          observed.rows,
          intent?.claims,
          negative,
          intent?.deleteIntent ? DocumentApiAction.Delete : undefined
        )
      : ReceiptVerdict.Absent;
    if (receipt === ReceiptVerdict.Conflict) {
      node.effectVerdict = EffectVerdict.Conflict;
      return;
    }
    if (negative || receipt === ReceiptVerdict.Noop) {
      node.effectVerdict = EffectVerdict.Noop;
      return;
    }
    if (receipt === ReceiptVerdict.Unverified) {
      node.effectVerdict = EffectVerdict.Unverified;
      return;
    }
    if (this.conflicts(node, observed, intent)) {
      node.effectVerdict = EffectVerdict.Conflict;
      return;
    }
    if (intent?.deleteIntent) {
      this.deleteArtifact(node, intent, observed);
      return;
    }
    if (intent?.documentApi?.action === DocumentApiAction.Version) {
      node.effectVerdict = EffectVerdict.Unverified;
      this.acknowledgeDocument(node, observed, intent);
      return;
    }
    this.applyTarget(
      node,
      observed,
      intent,
      receipt === ReceiptVerdict.Committed
    );
  }

  private applyTarget(
    node: Node,
    observed: Observed,
    intent: EffectIntent | undefined,
    committed: boolean
  ): void {
    const target = observed.target ?? node.target;
    if (!target) {
      node.effectVerdict = targetlessVerdict(node, observed, intent);
      if (intent?.materialHash) {
        this.acknowledgeDocument(node, observed, intent);
      }
      return;
    }
    const key = artifactKey(target);
    const prior = this.states.get(key);
    if (observed.identity && observed.target) {
      this.aliases.set(observed.identity, observed.target);
    }
    node.target ??= target;
    if (node.operation === Operation.Lookup) {
      if (
        observed.target?.kind === ArtifactKind.Document &&
        observed.identity &&
        observed.state.status === "APPROVED"
      ) {
        node.approvedPlan = true;
      }
      this.deferredDocuments.readBack(node, intent, observed);
      if (observed.target) {
        this.statusReadbacks.confirm(node, observed.target, observed.state);
      }
    }
    if (node.operation === Operation.Mutate) {
      settle(node, observed, intent, prior, committed);
      if (observed.changed !== false) {
        this.statusReadbacks.remember(
          node,
          target,
          observed.state,
          prior,
          intent
        );
      }
      rememberCommittedNames(node, observed, intent, committed);
      if (intent?.materialHash) {
        this.acknowledgeDocument(node, observed, intent);
      }
    }
    this.states.set(key, { ...prior, ...definedState(observed.state) });
  }

  private acknowledgeDocument(
    node: Node,
    observed: Observed,
    intent: EffectIntent
  ): void {
    const target =
      node.target ??
      (intent.identity ? this.aliases.get(intent.identity) : undefined);
    if (target) {
      this.deferredDocuments.acknowledge(
        node,
        target,
        intent,
        observed,
        this.states.get(artifactKey(target))
      );
    }
  }

  private deleteArtifact(
    node: Node,
    intent: EffectIntent,
    observed: Observed
  ): void {
    const target =
      node.target ??
      (intent.identity ? this.aliases.get(intent.identity) : undefined);
    if (
      target &&
      observed.deleted === true &&
      (target.kind === ArtifactKind.Document ||
        target.kind === ArtifactKind.Issue)
    ) {
      node.effect = target;
      node.effectVerdict = EffectVerdict.Verified;
      this.states.delete(artifactKey(target));
    } else {
      node.effectVerdict =
        observed.deleted === false
          ? EffectVerdict.Noop
          : EffectVerdict.Unverified;
    }
  }

  private conflicts(
    node: Node,
    observed: Observed,
    intent: EffectIntent | undefined
  ): boolean {
    if (observed.conflictingTarget) {
      return true;
    }
    const expected =
      node.target ??
      (intent?.identity ? this.aliases.get(intent.identity) : undefined);
    const actual = observed.target;
    const priorId = actual
      ? this.states.get(artifactKey(actual))?.identity
      : undefined;
    const priorAlias = observed.identity && this.aliases.get(observed.identity);
    if (
      (priorId && observed.identity && priorId !== observed.identity) ||
      (priorAlias && actual && artifactKey(priorAlias) !== artifactKey(actual))
    ) {
      return true;
    }
    if (expected && actual && artifactKey(expected) !== artifactKey(actual)) {
      return true;
    }
    if (
      intent?.pullCreation?.repo &&
      actual?.kind === ArtifactKind.PullRequest &&
      actual.repo !== intent.pullCreation.repo
    ) {
      return true;
    }
    return !!(
      intent?.identity &&
      observed.identity &&
      intent.identity !== observed.identity
    );
  }

  private review(node: Node, result: ResultRecord): void {
    const target = node.target;
    if (target?.kind !== ArtifactKind.PullRequest) {
      return;
    }
    const receipt = reviewReceipt(result, target);
    if (receipt.conflict) {
      node.effectVerdict = EffectVerdict.Conflict;
      return;
    }
    if (receipt.effect) {
      node.effect = receipt.effect;
      node.effectVerdict = EffectVerdict.Verified;
      return;
    }
    const data = resultPayload(result);
    if (
      !(node.tool && isTypedReview(node.tool)) &&
      (data.reviewed === true || data.submitted === true || data.reviewId)
    ) {
      node.effect = target;
      node.effectVerdict = EffectVerdict.Verified;
    }
  }
}

function targetlessVerdict(
  node: Node,
  observed: Observed,
  intent: EffectIntent | undefined
): EffectVerdict {
  return node.operation === Operation.Mutate &&
    observed.changed === false &&
    intent?.identity &&
    intent.identity === observed.identity
    ? EffectVerdict.Noop
    : EffectVerdict.Unverified;
}

function rememberCommittedNames(
  node: Node,
  observed: Observed,
  intent: EffectIntent | undefined,
  committed: boolean
): void {
  if (
    node.effect &&
    committed &&
    node.tool &&
    operationKind(node.tool) === "create"
  ) {
    node.committedNames = observed.bodyNames ?? intent?.submittedNames ?? [];
    node.committedObjectNames =
      observed.bodyObjectNames ?? intent?.submittedObjectNames;
    node.omittedNames = observed.omittedNames;
  }
}

function settle(
  node: Node,
  observed: Observed,
  intent: EffectIntent | undefined,
  prior: ArtifactState | undefined,
  committed: boolean
): void {
  const target = observed.target;
  const actual = observed.state;
  const before = intent?.previousStatus ?? prior?.status;
  const already =
    observed.changed === false ||
    (actual.version !== undefined &&
      prior?.version !== undefined &&
      actual.version <= prior.version &&
      !observed.changed &&
      !committed);
  if (already) {
    node.effectVerdict = EffectVerdict.Noop;
    return;
  }
  const updated = !!(
    before &&
    actual.status &&
    actual.status === intent?.status &&
    before !== actual.status
  );
  const version = !!(
    actual.version &&
    actual.versionId &&
    (node.tool ? versionTool.test(node.tool) : false)
  );
  const sameBody = !!(
    intent?.bodyHash &&
    intent.bodyHash === actual.bodyHash &&
    actual.bodyHash !== prior?.bodyHash &&
    actual.version
  );
  const created = !!(
    node.tool &&
    createTool.test(node.tool) &&
    observed.identity
  );
  if (
    target &&
    (committed ||
      observed.changed ||
      updated ||
      version ||
      sameBody ||
      created ||
      observed.createdPull)
  ) {
    node.effectVerdict = EffectVerdict.Verified;
    node.effect = target;
    node.effectIdentity = observed.identity;
  } else {
    node.effectVerdict = EffectVerdict.Unverified;
  }
}

function definedState(state: ArtifactState): ArtifactState {
  return {
    ...(state.bodyHash !== undefined && { bodyHash: state.bodyHash }),
    ...(state.identity !== undefined && { identity: state.identity }),
    ...(state.status !== undefined && { status: state.status }),
    ...(state.updatedAt !== undefined && { updatedAt: state.updatedAt }),
    ...(state.version !== undefined && { version: state.version }),
    ...(state.versionId !== undefined && { versionId: state.versionId }),
    ...(state.materialHash !== undefined && {
      materialHash: state.materialHash,
    }),
  };
}

const createTool = /(?:^|__)(?:create[-_](?:document|issue|feature|ticket))$/i;
const versionTool = /(?:^|__)(?:create|save|update)[-_]document[-_]version$/i;
const dryRun = /(?:^|\s)--(?:dry-run|no-op)(?:\s|$)/;

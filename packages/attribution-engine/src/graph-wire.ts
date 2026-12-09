import { z } from "zod";
import { RebuildCause } from "./cache-rebuild.ts";
import { EffectVerdict } from "./effects.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import {
  type CaptureGraph,
  EdgeKind,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import { TimeSource } from "./ledger.ts";
import { CarryReason } from "./ledger-math.ts";
import {
  ContextOrigin,
  DiagnosticReason,
  Harness,
  RecordKind,
  TokenKind,
  UsageSource,
} from "./model.ts";
import { Detector } from "./rules/detectors.ts";
import { segmentEventSchema } from "./segment-events.ts";

const amount = z.number().int().nonnegative();
const text = z.string();
const maybeText = text.optional();
const maybeAmount = amount.optional();
const units = z.partialRecord(z.enum(TokenKind), amount);
const unfamiliarUnits = z.array(z.object({ name: text, count: amount }));
export const artifactReference = z.object({
  id: text,
  kind: z.enum(ArtifactKind),
  repo: maybeText,
});
const linkMix = z.object({
  known: z.boolean(),
  items: z.array(z.object({ artifact: artifactReference, weight: amount })),
});
const handbacks = z.object({
  finalReplies: z.array(z.tuple([amount, text])),
  materialUses: z
    .array(
      z.object({
        source: amount,
        received: amount,
        sink: amount,
        worker: maybeText,
        paidRead: maybeAmount,
      })
    )
    .optional(),
  materialReceipts: z
    .array(
      z.object({
        node: amount,
        line: amount,
        artifact: artifactReference,
        directory: maybeText,
        witness: maybeAmount,
      })
    )
    .optional(),
  materialReadbacks: z.array(amount).optional(),
  mergeChecks: z.array(amount).optional(),
  statusCalls: z.array(amount).optional(),
  launchPrompts: z.array(z.tuple([amount, text])).optional(),
  promptUse: z
    .array(z.tuple([amount, z.object({ body: text, mix: linkMix })]))
    .optional(),
  handbackUse: z.array(
    z.object({
      digest: text,
      node: amount,
      uniqueWorkerRequired: z.literal(true).optional(),
      mix: linkMix,
    })
  ),
});
const terms = z.object({
  artifacts: z.array(artifactReference),
  names: z.array(text),
  paths: z.array(text),
});
const parts = z.object({ carry: units, overhead: units, own: units });
const position = {
  line: amount,
  cwd: maybeText,
  ordinal: maybeAmount,
  time: maybeText,
};
const runIdentity = z.object({ id: text, repo: maybeText });
const node = z.object({
  ...position,
  answerFinal: z.boolean().optional(),
  approvedPlan: z.literal(true).optional(),
  followupPlan: maybeText,
  stagedPaths: z.array(text).optional(),
  bareCommit: z.literal(true).optional(),
  assignedOutput: z
    .union([z.literal(ArtifactKind.Document), z.literal(ArtifactKind.Issue)])
    .optional(),
  branch: artifactReference.optional(),
  branchCommit: artifactReference.optional(),
  publishedObject: z.literal(true).optional(),
  ciRun: runIdentity.optional(),
  ciProofs: z
    .array(z.object({ run: runIdentity, target: artifactReference }))
    .optional(),
  commitIntent: z.literal(true).optional(),
  commissionedBranch: z
    .object({ artifact: artifactReference, cwd: z.string() })
    .optional(),
  continuesTask: z.literal(true).optional(),
  commitEvidence: artifactReference.optional(),
  checklistOpen: z.boolean().optional(),
  checkedCommit: artifactReference.optional(),
  branchPublication: maybeText,
  recordedGitCreation: z
    .object({
      branch: maybeText,
      worktree: z.object({ path: text, branch: text }).optional(),
    })
    .optional(),
  bytes: amount,
  effect: artifactReference.optional(),
  effectIdentity: maybeText,
  effectLine: maybeAmount,
  effectVerdict: z.enum(EffectVerdict).optional(),
  evidence: terms,
  failed: z.boolean().optional(),
  index: amount,
  kind: z.enum(NodeKind),
  launchRoster: z.array(text).nullable().optional(),
  localPurpose: z.boolean().optional(),
  nestedIn: maybeText,
  operation: z.enum(Operation).optional(),
  ownerLine: maybeAmount,
  paidPull: artifactReference.optional(),
  produces: terms,
  pullTargets: z.array(artifactReference).optional(),
  pullHeads: z
    .array(z.object({ pull: artifactReference, branch: text, repo: maybeText }))
    .optional(),
  requestId: maybeText,
  itemWatermark: maybeAmount,
  resultLine: maybeAmount,
  resultTime: maybeText,
  resultThreadRefs: z.array(text).optional(),
  scope: artifactReference.optional(),
  statusWrite: z.literal(true).optional(),
  stepId: maybeText,
  target: artifactReference.optional(),
  threadRefs: z.array(text).optional(),
  tool: maybeText,
  turn: amount,
  workdir: text.nullable().optional(),
  cellId: maybeText,
  shellSession: maybeAmount,
  waitCell: maybeText,
  pollSession: maybeAmount,
  commitCheck: z.literal(true).optional(),
  commitCall: z.literal(true).optional(),
  printedBranch: maybeText,
  namedRuns: z.array(text).optional(),
  namedCommits: z.array(text).optional(),
  printedRuns: z.array(text).optional(),
  printedShas: z.array(text).optional(),
  commandPaths: z.array(text).optional(),
  checkRun: z.literal(true).optional(),
  editedPaths: z.array(text).optional(),
  e5Command: maybeText,
  chainDirectory: maybeText,
  worktreeRoot: maybeText,
});
const thread = z.object({
  ...position,
  commandLaunch: maybeText,
  commandParentId: maybeText,
  kind: z.literal(RecordKind.Thread),
  id: text,
  sessionId: text,
  parentId: maybeText,
  launchId: maybeText,
  launchAt: maybeText,
  launchParentId: maybeText,
  launchParentTime: maybeText,
  stampAt: maybeAmount,
  stampParentId: maybeText,
  stampParentTime: maybeText,
  forkedFromId: maybeText,
  historyStart: maybeAmount,
  resumed: z.boolean().optional(),
});
const ledger = z.object({
  compactionsUnmeasured: amount,
  counterBaselinesUnmeasured: amount,
  counterResets: amount,
  harness: z.enum(Harness),
  diagnostics: z.partialRecord(z.enum(DiagnosticReason), amount),
  contextOrigins: z.partialRecord(z.enum(ContextOrigin), amount).optional(),
  totals: units,
  missingAdvisors: z
    .array(
      z.object({ id: text, ownerId: maybeText, model: maybeText, line: amount })
    )
    .optional(),
  unfamiliarObservations: z
    .array(z.object({ id: text, units: unfamiliarUnits }))
    .optional(),
  threads: z.array(thread),
  requests: z.array(
    z.object({
      carryReason: z.enum(CarryReason),
      compacted: z.boolean(),
      counterEvidenceKey: maybeText,
      cwd: maybeText,
      day: maybeText,
      firstLine: amount,
      fullPromptTokens: maybeAmount,
      id: text,
      lastLine: amount,
      model: maybeText,
      ordinal: maybeAmount,
      ownerId: maybeText,
      parts,
      process: amount,
      requestLogId: maybeText,
      rebuild: z
        .object({
          units,
          inferred: z.literal(true),
          causes: z.array(z.enum(RebuildCause)),
          retainedIds: z.array(text).optional(),
          idleMs: maybeAmount,
        })
        .optional(),
      role: maybeText,
      sampledThrough: maybeAmount,
      reasoningOutputTokens: maybeAmount,
      initialSetupUsed: z.literal(true).optional(),
      source: z.enum(UsageSource),
      tier: maybeText,
      speed: maybeText,
      serviceTier: maybeText,
      time: maybeText,
      timeSource: z.enum(TimeSource),
      units,
      unfamiliarUnits: unfamiliarUnits.optional(),
      unledgeredCacheRead: z.number().int().positive().optional(),
      usageLines: z.array(amount),
    })
  ),
});

export const graphSchema = z.object({
  handbacks: handbacks.optional(),
  ledger,
  nodes: z.array(node),
  edges: z.array(
    z.object({
      detector: z.enum(Detector).optional(),
      from: amount,
      to: amount,
      kind: z.enum(EdgeKind),
      weight: amount,
    })
  ),
  gapLines: z.array(amount).optional(),
  segments: z.array(segmentEventSchema).optional(),
}) satisfies z.ZodType<CaptureGraph>;

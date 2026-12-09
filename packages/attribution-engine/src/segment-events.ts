import { posix } from "node:path";
import { z } from "zod";
import { type Artifact, ArtifactKind, artifactSlug } from "./evidence-terms.ts";

export const SegmentKind = {
  Directive: "prompt_direct",
  Delivery: "prompt_delivery",
  Mention: "prompt_mention",
  Ambiguous: "prompt_ambiguous",
  Follow: "prompt_follow",
  Reset: "prompt_reset",
  Number: "prompt_number",
  NativeStart: "native_start",
  ScheduledBranch: "scheduled_branch",
  Gap: "capture_gap",
  Checkout: "checkout",
  CheckoutIntent: "checkout_intent",
  BranchRead: "branch_read",
  BranchCommit: "branch_commit",
  BranchPublication: "branch_publication",
  BranchReview: "branch_review",
  BranchReviewIntent: "branch_review_intent",
  BranchSwitch: "branch_switch",
  PullCheckout: "pr_checkout",
  PullCreate: "pr_create",
  PullRead: "pr_read",
  PullHead: "pr_head",
  PullReadIntent: "pr_read_intent",
  PullMutate: "pr_mutate",
  PullMutateIntent: "pr_mutate_intent",
  DocumentRead: "doc_read",
  DocumentReadIntent: "doc_read_intent",
  DocumentWrite: "doc_write",
  DocumentWriteIntent: "doc_write_intent",
  DocumentCreate: "doc_create",
  DocumentComment: "doc_comment",
  FileRead: "file_read",
  FileWrite: "file_write",
  FileWriteIntent: "file_write_intent",
  DraftStart: "draft_start",
  SourceInspection: "source_inspection",
  Goal: "goal",
  Launch: "launch",
  LaunchSeed: "launch_seed",
  PaidRead: "paid_read",
  SavedFile: "saved_file",
  PaidReport: "paid_report",
  PaidStatusRead: "paid_status_read",
  WritePreamble: "write_preamble",
} as const;
export type SegmentKind = (typeof SegmentKind)[keyof typeof SegmentKind];

export const PromptTrait = {
  PullAction: "pr_action",
  Implementation: "implementation",
  PlanOnly: "plan_only",
} as const;
export type PromptTrait = (typeof PromptTrait)[keyof typeof PromptTrait];

const commitSha = /^[a-f0-9]{7,64}$/;

export const segmentEventSchema = z
  .object({
    line: z.number().int().nonnegative(),
    kind: z.enum(SegmentKind),
    targets: z.array(z.string()),
    call: z.number().int().positive().optional(),
    callId: z.string().optional(),
    dispatchResult: z.number().int().positive().optional(),
    branchRepository: z
      .string()
      .regex(/^[\w.-]+\/[\w.-]+$/)
      .optional(),
    callTurn: z.number().int().nonnegative().optional(),
    cwd: z.string().optional(),
    publishedObject: z.literal(true).optional(),
    detail: z.string().optional(),
    pullHead: z
      .object({ branch: z.string(), repo: z.string().optional() })
      .optional(),
    time: z.number().optional(),
    hints: z.array(z.string()).optional(),
    followupPlan: z.string().optional(),
    traits: z.array(z.enum(PromptTrait)).optional(),
    declared: z.array(z.string()).optional(),
    commissioned: z.array(z.string()).optional(),
    proofPath: z.string().optional(),
    reviewOrigin: z.number().int().positive().optional(),
    reviewPath: z.string().optional(),
    verified: z.literal(true).optional(),
    commit: z
      .object({
        sha: z.string().regex(commitSha),
        receipt: z.number().int().positive(),
      })
      .optional(),
  })
  .refine(validSegmentTargets, {
    path: ["targets"],
    message: "Targets must match the event kind",
  });
export type SegmentEvent = z.infer<typeof segmentEventSchema>;

export function segmentArtifact(target: string): Artifact {
  const pull = qualifiedPull.exec(target);
  if (pull?.[1] && pull[2]) {
    return { kind: ArtifactKind.PullRequest, repo: pull[1], id: pull[2] };
  }
  return (
    artifactSlug(target) ?? {
      kind:
        fileName.test(target) || extraSlug.test(target)
          ? ArtifactKind.Document
          : ArtifactKind.Branch,
      id: target,
    }
  );
}

export function isPrompt(event: SegmentEvent): boolean {
  return event.kind.startsWith("prompt_");
}

export function issueTarget(targets: readonly string[]): string | undefined {
  return unique(targets.filter((target) => issueSlug.test(target)));
}

export function unique<T>(values: Iterable<T>): T | undefined {
  const distinct = new Set(values);
  if (distinct.size === 1) {
    return distinct.values().next().value;
  }
}

export function segmentLowerBound(
  events: readonly Pick<SegmentEvent, "line">[],
  line: number
): number {
  let from = 0;
  let to = events.length;
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    if ((events[middle]?.line ?? Number.POSITIVE_INFINITY) < line) {
      from = middle + 1;
    } else {
      to = middle;
    }
  }
  return from;
}

const qualifiedPull = /^([\w.-]+\/[\w.-]+)#([1-9]\d*)$/;
const fileName = /^[\w.@+-]+\.(?:mdx?|txt|adoc|rst|html)$/i;
const segmentBranch = /^(?!refs\/)(?:[\w.+-]+\/){0,5}[\w.+-]+$/;
const barePull = /^[1-9]\d*$/;
const typedPrefix =
  /^(?:ISS|FEA|PRD|PLN|FND|ADR|REQ|PRO|PLAN|DES|DOC|CHK|BUG)-/i;
const slugNumber = /-[1-9]\d*$/;
const extraSlug = /^(?:DES|DOC|CHK|BUG)-[1-9]\d*$/;
const issueSlug = /^(?:ISS|FEA)-/;

type TargetRule = {
  min: number;
  max: number;
  accepts: (target: string) => boolean;
};

export function validSegmentTargets(event: {
  kind: SegmentKind;
  targets: readonly string[];
  proofPath?: string;
  reviewOrigin?: number;
  pullHead?: { branch: string; repo?: string };
  call?: number;
  callTurn?: number;
  line?: number;
  commit?: { sha: string; receipt: number };
}): boolean {
  const { targets } = event;
  const rule = targetRules[event.kind];
  return (
    targets.length >= rule.min &&
    targets.length <= rule.max &&
    new Set(targets).size === targets.length &&
    targets.every(rule.accepts) &&
    (event.kind !== SegmentKind.PullHead ||
      Boolean(event.pullHead && branchTarget(event.pullHead.branch))) &&
    (event.kind !== SegmentKind.BranchReview ||
      (event.reviewOrigin !== undefined &&
        event.call !== undefined &&
        event.reviewOrigin < event.call)) &&
    (event.kind !== SegmentKind.BranchCommit ||
      Boolean(
        event.commit &&
          commitSha.test(event.commit.sha) &&
          event.callTurn !== undefined &&
          event.call &&
          event.line &&
          event.callTurn < event.call &&
          event.call < event.commit.receipt &&
          event.commit.receipt <= event.line
      )) &&
    (event.kind !== SegmentKind.SavedFile ||
      Boolean(
        event.proofPath &&
          posix.isAbsolute(event.proofPath) &&
          posix.normalize(event.proofPath) === event.proofPath &&
          posix.basename(event.proofPath) === targets[0]
      ))
  );
}

function typedArtifact(target: string): boolean {
  return (
    slugNumber.test(target) &&
    Boolean(artifactSlug(target) || extraSlug.test(target))
  );
}

function branchTarget(target: string): boolean {
  return segmentBranch.test(target);
}

function artifactTarget(target: string): boolean {
  return (
    qualifiedPull.test(target) ||
    typedArtifact(target) ||
    fileName.test(target) ||
    (branchTarget(target) && !typedPrefix.test(target))
  );
}

const noTargets = { min: 0, max: 0, accepts: () => false };
const artifact = { min: 1, max: 1, accepts: artifactTarget };
const branch = { min: 1, max: 1, accepts: branchTarget };
const pull = {
  min: 1,
  max: 1,
  accepts: (target: string) => qualifiedPull.test(target),
};
const document = { min: 1, max: 1, accepts: typedArtifact };
const file = {
  min: 1,
  max: 1,
  accepts: (target: string) => fileName.test(target),
};
const targetRules: Record<SegmentKind, TargetRule> = {
  [SegmentKind.Directive]: artifact,
  [SegmentKind.Delivery]: artifact,
  [SegmentKind.Mention]: artifact,
  [SegmentKind.Ambiguous]: { ...artifact, max: Number.POSITIVE_INFINITY },
  [SegmentKind.Follow]: noTargets,
  [SegmentKind.Reset]: noTargets,
  [SegmentKind.Number]: {
    min: 1,
    max: 1,
    accepts: (target) => barePull.test(target),
  },
  [SegmentKind.NativeStart]: noTargets,
  [SegmentKind.ScheduledBranch]: branch,
  [SegmentKind.Gap]: noTargets,
  [SegmentKind.Checkout]: { ...branch, min: 0 },
  [SegmentKind.CheckoutIntent]: { ...branch, min: 0 },
  [SegmentKind.BranchRead]: branch,
  [SegmentKind.BranchCommit]: branch,
  [SegmentKind.BranchPublication]: branch,
  [SegmentKind.BranchReview]: branch,
  [SegmentKind.BranchReviewIntent]: branch,
  [SegmentKind.BranchSwitch]: branch,
  [SegmentKind.PullCheckout]: pull,
  [SegmentKind.PullCreate]: pull,
  [SegmentKind.PullRead]: pull,
  [SegmentKind.PullHead]: pull,
  [SegmentKind.PullReadIntent]: pull,
  [SegmentKind.PullMutate]: pull,
  [SegmentKind.PullMutateIntent]: pull,
  [SegmentKind.DocumentRead]: document,
  [SegmentKind.DocumentReadIntent]: document,
  [SegmentKind.DocumentWrite]: document,
  [SegmentKind.DocumentWriteIntent]: document,
  [SegmentKind.DocumentCreate]: document,
  [SegmentKind.DocumentComment]: document,
  [SegmentKind.FileRead]: file,
  [SegmentKind.FileWrite]: file,
  [SegmentKind.FileWriteIntent]: file,
  [SegmentKind.DraftStart]: noTargets,
  [SegmentKind.SourceInspection]: noTargets,
  [SegmentKind.Goal]: artifact,
  [SegmentKind.Launch]: artifact,
  [SegmentKind.LaunchSeed]: artifact,
  [SegmentKind.PaidRead]: {
    min: 1,
    max: Number.POSITIVE_INFINITY,
    accepts: typedArtifact,
  },
  [SegmentKind.SavedFile]: file,
  [SegmentKind.PaidReport]: artifact,
  [SegmentKind.PaidStatusRead]: document,
  [SegmentKind.WritePreamble]: noTargets,
};

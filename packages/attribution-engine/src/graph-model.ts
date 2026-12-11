import type { RunIdentity, RunProof } from "./ci-evidence.ts";
import type { EffectVerdict } from "./effects.ts";
import type { Artifact, ArtifactKind, Terms } from "./evidence-terms.ts";
import type { Fingerprints } from "./fingerprints.ts";
import type { HandbackEvidence } from "./handback-evidence.ts";
import type { Ledger } from "./ledger.ts";
import type { PullHead } from "./pull-head.ts";
import type { Detector } from "./rules/detectors.ts";
import type { SegmentEvent } from "./segment-events.ts";

export const NodeKind = {
  Prompt: "prompt",
  Answer: "answer",
  Call: "call",
} as const;
export type NodeKind = (typeof NodeKind)[keyof typeof NodeKind];

export const EdgeKind = {
  Name: "name",
  File: "file",
  Readback: "readback",
  IdReference: "id_reference",
  PathScope: "path_scope",
  Effect: "effect",
  Fingerprint: "content_fingerprint",
  TaskScope: "task_scope",
  Launch: "launch",
} as const;
export type EdgeKind = (typeof EdgeKind)[keyof typeof EdgeKind];

export const Operation = {
  Read: "read",
  Edit: "edit",
  Lookup: "lookup",
  Mutate: "mutate",
  Shell: "shell",
  Launch: "launch",
  Wait: "wait",
  Status: "status",
  Review: "review",
  Other: "other",
} as const;
export type Operation = (typeof Operation)[keyof typeof Operation];

export type Node = {
  answerFinal?: boolean;
  approvedPlan?: true;
  followupPlan?: string;
  stagedPaths?: string[];
  bareCommit?: true;
  branch?: Artifact;
  branchCommit?: Artifact;
  ciRun?: RunIdentity;
  ciProofs?: RunProof[];
  commitIntent?: true;
  commissionedBranch?: { artifact: Artifact; cwd: string };
  continuesTask?: true;
  commitEvidence?: Artifact;
  checklistOpen?: boolean;
  checkedCommit?: Artifact;
  branchPublication?: string;
  recordedGitCreation?: {
    branch?: string;
    worktree?: { path: string; branch: string };
  };
  publishedObject?: true;
  bytes: number;
  committedObjectNames?: string[];
  committedNames?: string[];
  cwd?: string;
  effect?: Artifact;
  effectIdentity?: string;
  effectLine?: number;
  effectVerdict?: EffectVerdict;
  fingerprints?: Fingerprints[];
  evidence: Terms;
  executionItem?: boolean;
  failed?: boolean;
  index: number;
  kind: NodeKind;
  launchEnded?: string;
  launchRoster?: readonly string[] | null;
  line: number;
  localPurpose?: boolean;
  nestedIn?: string;
  operation?: Operation;
  ownerLine?: number;
  assignedOutput?: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  paidPull?: Artifact;
  omittedNames?: string[];
  produces: Terms;
  pullTargets?: readonly Artifact[];
  pullHeads?: readonly PullHead[];
  requestId?: string;
  itemWatermark?: number;
  resultLine?: number;
  resultTime?: string;
  resultThreadRefs?: readonly string[];
  scope?: Artifact;
  statusWrite?: true;
  stepId?: string;
  target?: Artifact;
  threadRefs?: readonly string[];
  time?: string;
  tool?: string;
  turn: number;
  workdir?: string | null;
  cellId?: string;
  shellSession?: number;
  waitCell?: string;
  pollSession?: number;
  commitCheck?: true;
  commitCall?: true;
  printedBranch?: string;
  namedRuns?: string[];
  namedCommits?: string[];
  printedRuns?: string[];
  printedShas?: string[];
  commandPaths?: string[];
  checkRun?: true;
  editedPaths?: string[];
  e5Command?: string;
  chainDirectory?: string;
  worktreeRoot?: string;
};

export type Edge = {
  detector?: Detector;
  from: number;
  kind: EdgeKind;
  to: number;
  weight: number;
};

export type CaptureGraph = {
  edges: Edge[];
  gapLines?: number[];
  handbacks?: HandbackEvidence;
  ledger: Ledger;
  nodes: Node[];
  segments?: SegmentEvent[];
};

export function emptyTerms(): Terms {
  return { artifacts: [], names: [], paths: [] };
}

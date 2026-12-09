export const LedgerScope = {
  Off: "off",
  Process: "process",
  Graph: "graph",
  GraphArtifact: "graph-artifact",
  GraphTask: "graph-task",
  Ruling: "ruling",
  RulingStrict: "ruling-strict",
  RulingIdentity: "ruling-identity",
  RulingIdentityMerge: "ruling-identity-merge",
  RulingIdentityDelayedMerge: "ruling-identity-delayed-merge",
  ReceiptsMerge: "receipts-merge",
  ReceiptsDelayed: "receipts-delayed",
  ReceiptsDelayedMerge: "receipts-delayed-merge",
  StrictMerge: "strict-merge",
  StrictDelayed: "strict-delayed",
  StrictReceipts: "strict-receipts",
  L1: "l1",
  L1Gap: "l1-gap",
  L1Dir: "l1-dir",
  L1DirFence: "l1-dir-fence",
  L1Rulings: "l1-rulings",
  L1DirFenceDoc: "l1-dir-fence-doc",
  L1Commit: "l1-commit",
  L2: "l2",
  L2DocumentPhase: "l2-document-phase",
  L3: "l3",
  L3DocumentPhase: "l3-document-phase",
  L3Commit: "l3-commit",
  L3Awaited: "l3-awaited",
  L3LastWrite: "l3-e5",
  L3LastWriteReads: "l3-e5n",
  L4: "l4",
  L4Workdir: "l4-workdir",
  WlDocumentEarly: "wl-document-early",
  WlCommit: "wl-commit",
  WlPrepBranch: "wl-prep-branch",
  L4WorkdirPrepBranch: "l4-workdir-prep-branch",
  WlFamilyBranch: "wl-family-branch",
  C1: "c1",
  Wl2: "wl2",
  Wl2FamilyBeforeLast: "wl2-family-before-last",
  C2FamilyBeforeLast: "c2-family-before-last",
  C2: "c2",
  M: "m",
  MBroad: "m-e5-broad",
  MCommandPaths: "m-command-paths",
  MCommandPathsBroad: "m-command-paths-e5-broad",
  MProvenPush: "m-proven-push",
  M2: "m2",
  M2Wrapper: "m2-wrapper",
  M3: "m3",
  M4: "m4",
  M5: "m5",
  M5OrderedJoin: "m5-ordered-join",
  M6: "m6",
  M6CodeHostPush: "m6-code-host-push",
  M7: "m7",
  M7ExitEcho: "m7-exit-echo",
  M7HookRewrite: "m7-hook-rewrite",
  M8: "m8",
  M9: "m9",
  M8E5Broad: "m8-e5-broad",
  M8E5Open: "m8-e5-open",
  M8E5Middle: "m8-e5-middle",
  M8E4: "m8-e4",
  M10: "m10",
  M10PlanPhase: "m10-plan-phase",
  M10PlanPhaseFamily: "m10-plan-phase2",
  M10PlanPhasePath: "m10-plan-phase3",
  M11: "m11",
  M11PrWrites: "m11-pr-writes",
  M12: "m12",
  M12EvenSplit: "m12-even-split",
  M13TruncatedHead: "m13-truncated-head",
  M12E5Middle: "m12-e5-middle",
  M12E5MiddleA: "m12-e5-middle-a",
  M12E5Open: "m12-e5-open",
  M12HookChained: "m12-hook-chained",
  M12E5Signal: "m12-e5-signal",
  M12E5SignalFiles: "m12-e5-signal-files",
  M12DirJoin: "m12-dir-join",
  M12DirJoinCd: "m12-dir-join-cd",
  M12DirJoinDepth: "m12-dir-join-depth",
  M12DirJoinGitConfig: "m12-dir-join-gitc",
  M12DirJoinMiddleA: "m12-dir-join-mida",
  M13: "m13",
  M13E5Middle: "m13-e5-middle",
  M13E5MiddleA: "m13-e5-middle-a",
  M13E5Open: "m13-e5-open",
  M13E5Signal: "m13-e5-signal",
  M13E5SignalFiles: "m13-e5-signal-files",
  M13HookRewrite: "m13-hook-rewrite",
  M13HookChained: "m13-hook-chained",
  M13EvenSplit: "m13-even-split",
  M13DirJoinCd: "m13-dir-join-cd",
  M13DirJoinGitConfig: "m13-dir-join-gitc",
  C1Narrow: "c1n",
  C1Identity: "c1-id",
  C1NarrowIdentity: "c1n-id",
  L4WorkdirFamilyBranch: "l4-workdir-family-branch",
  L4WorkdirDocumentEarly: "l4-workdir-document-early",
  L4WorkdirCommit: "l4-workdir-commit",
  L1ChatOnly: "l1-211",
  L1CommitCheck: "l1-212",
  L4DocumentPhase: "l4-document-phase",
  L4Commit: "l4-commit",
} as const;
export type LedgerScope = (typeof LedgerScope)[keyof typeof LedgerScope];

export type Features = {
  join?: true;
  crossProcess?: true;
  documentFirst?: true;
  taskWorkspace?: true;
  lastWrite?: true;
  strict?: true;
  identity?: true;
  mergeWrites?: true;
  delayedReceipts?: true;
  gapJoin?: true;
  dirResolve?: true;
  crossTask?: true;
  chatOnlyGuard?: true;
  commitCheckGuard?: true;
  assignedDocument?: true;
  commitIdentity?: true;
  documentPhase?: true;
  awaitedWrites?: true;
  lastWriteReads?: true;
  lastWriteBroad?: true;
  commandPaths?: true;
  lastWriteWorkdir?: true;
  lastWriteObjects?: true;
  documentPhaseEarly?: true;
  prepBranch?: true;
  familyBranch?: true;
  prepIdentity?: true;
  familyBeforeLast?: true;
  provenPush?: true;
  wrapperReceipts?: true;
  commitNeedsPush?: true;
  commitPushLink?: true;
  orderedJoin?: true;
  codeHostPushOnly?: true;
  exitOnlyEcho?: true;
  hookRewrite?: true;
  implementationFirst?: true;
  planPhaseNoBranch?: true;
  planPhaseBranchFamily?: true;
  planPhaseWorktreePath?: true;
  prWriteReceipts?: true;
  evenSplit?: true;
  truncatedHead?: true;
  reviewPacketHold?: true;
  chainedPushRef?: true;
  e5Signal?: true;
  e5SignalFiles?: true;
  cdJoin?: true;
  depthJoin?: true;
  gitConfigCommit?: true;
};

const graphTask: Features = {
  join: true,
  crossProcess: true,
  documentFirst: true,
  taskWorkspace: true,
};
const ruling: Features = { ...graphTask, lastWrite: true };
const strict: Features = { ...ruling, strict: true };
const l1: Features = { ...graphTask, mergeWrites: true, delayedReceipts: true };
const rulings: Features = { chatOnlyGuard: true, commitCheckGuard: true };
const l2: Features = { ...l1, ...rulings, lastWrite: true };
const l3: Features = {
  ...l1,
  ...rulings,
  dirResolve: true,
  gapJoin: true,
  crossTask: true,
};
const l4: Features = { ...l3, lastWriteReads: true };
const wl: Features = { ...l3, lastWrite: true };
const l4w: Features = { ...l4, lastWriteWorkdir: true };
const earlyPhase: Features = { documentPhase: true, documentPhaseEarly: true };
const wl2: Features = { ...wl, prepBranch: true, familyBranch: true };
const candidateArms: Features = {
  ...earlyPhase,
  prepBranch: true,
  familyBranch: true,
};
const mArms: Features = { ...l3, ...candidateArms, prepIdentity: true };
const m: Features = { ...mArms, lastWriteReads: true, lastWriteWorkdir: true };
const m2: Features = { ...m, provenPush: true };
const m3: Features = { ...m2, wrapperReceipts: true };
const m4: Features = { ...m3, commitNeedsPush: true };
const m5: Features = { ...m4, commitPushLink: true };
const m6: Features = { ...m5, orderedJoin: true };
const m7: Features = { ...m6, codeHostPushOnly: true };
const m8: Features = { ...m7, exitOnlyEcho: true };
const m9: Features = { ...m8, hookRewrite: true };
const m8Broad: Features = { ...m8, lastWriteBroad: true, commandPaths: true };
const m8Middle: Features = {
  ...m8,
  lastWriteReads: undefined,
  lastWriteWorkdir: undefined,
  lastWriteObjects: true,
};
const m8Open: Features = {
  ...m8,
  lastWriteReads: undefined,
  lastWriteWorkdir: undefined,
};
const m8E4: Features = { ...m8, implementationFirst: true };
const m10: Features = m8E4;
const m10PlanPhase: Features = { ...m10, planPhaseNoBranch: true };
const m10PlanPhaseFamily: Features = {
  ...m10PlanPhase,
  planPhaseBranchFamily: true,
};
const m11: Features = m10PlanPhaseFamily;
const m11PrWrites: Features = { ...m11, prWriteReceipts: true };
const m12: Features = m11PrWrites;
const m12EvenSplit: Features = { ...m12, evenSplit: true };
const m12Middle: Features = {
  ...m12,
  lastWriteReads: undefined,
  lastWriteWorkdir: undefined,
  lastWriteObjects: true,
};
const m12MiddleA: Features = { ...m12Middle, reviewPacketHold: true };
const m12Open: Features = {
  ...m12,
  lastWriteReads: undefined,
  lastWriteWorkdir: undefined,
};
const m12HookChained: Features = {
  ...m12,
  hookRewrite: true,
  chainedPushRef: true,
};
const m12Signal: Features = { ...m12MiddleA, e5Signal: true };
const m12SignalFiles: Features = { ...m12Signal, e5SignalFiles: true };
const dirJoin: Features = {
  cdJoin: true,
  depthJoin: true,
  gitConfigCommit: true,
};
const m12DirJoin: Features = { ...m12, ...dirJoin };
const m12DirJoinMiddleA: Features = { ...m12MiddleA, ...dirJoin };
const m13: Features = { ...m12, depthJoin: true };
const m13Middle: Features = {
  ...m13,
  lastWriteReads: undefined,
  lastWriteWorkdir: undefined,
  lastWriteObjects: true,
};
const m13MiddleA: Features = { ...m13Middle, reviewPacketHold: true };
const m13Open: Features = {
  ...m13,
  lastWriteReads: undefined,
  lastWriteWorkdir: undefined,
};
const m13Signal: Features = { ...m13MiddleA, e5Signal: true };
const m13HookChained: Features = {
  ...m13,
  hookRewrite: true,
  chainedPushRef: true,
};
const m13TruncatedHead: Features = { ...m13, truncatedHead: true };
const m10PlanPhasePath: Features = {
  ...m10PlanPhaseFamily,
  planPhaseWorktreePath: true,
};
const rulingIdentity: Features = { ...ruling, identity: true };
const rulingMerge: Features = { ...rulingIdentity, mergeWrites: true };
export const scopeFeatures: Record<LedgerScope, Features | undefined> = {
  [LedgerScope.Off]: undefined,
  [LedgerScope.Process]: { join: true },
  [LedgerScope.Graph]: { join: true, crossProcess: true },
  [LedgerScope.GraphArtifact]: {
    join: true,
    crossProcess: true,
    documentFirst: true,
  },
  [LedgerScope.GraphTask]: graphTask,
  [LedgerScope.Ruling]: ruling,
  [LedgerScope.RulingStrict]: strict,
  [LedgerScope.RulingIdentity]: rulingIdentity,
  [LedgerScope.RulingIdentityMerge]: rulingMerge,
  [LedgerScope.RulingIdentityDelayedMerge]: {
    ...rulingMerge,
    delayedReceipts: true,
  },
  [LedgerScope.ReceiptsMerge]: { mergeWrites: true },
  [LedgerScope.ReceiptsDelayed]: { delayedReceipts: true },
  [LedgerScope.ReceiptsDelayedMerge]: {
    mergeWrites: true,
    delayedReceipts: true,
  },
  [LedgerScope.StrictMerge]: { ...strict, mergeWrites: true },
  [LedgerScope.StrictDelayed]: { ...strict, delayedReceipts: true },
  [LedgerScope.L1]: l1,
  [LedgerScope.L1Gap]: { ...l1, gapJoin: true },
  [LedgerScope.L1Dir]: { ...l1, dirResolve: true },
  [LedgerScope.L1Rulings]: { ...l1, ...rulings },
  [LedgerScope.L1ChatOnly]: { ...l1, chatOnlyGuard: true },
  [LedgerScope.L1CommitCheck]: { ...l1, commitCheckGuard: true },
  [LedgerScope.L1Commit]: { ...l1, commitIdentity: true },
  [LedgerScope.L2]: l2,
  [LedgerScope.L2DocumentPhase]: { ...l2, documentPhase: true },
  [LedgerScope.L3]: l3,
  [LedgerScope.L3DocumentPhase]: { ...l3, documentPhase: true },
  [LedgerScope.L3Commit]: { ...l3, commitIdentity: true },
  [LedgerScope.L3Awaited]: { ...l3, awaitedWrites: true },
  [LedgerScope.L3LastWrite]: wl,
  [LedgerScope.WlDocumentEarly]: { ...wl, ...earlyPhase },
  [LedgerScope.WlCommit]: { ...wl, commitIdentity: true },
  [LedgerScope.WlPrepBranch]: { ...wl, prepBranch: true },
  [LedgerScope.L4WorkdirPrepBranch]: { ...l4w, prepBranch: true },
  [LedgerScope.WlFamilyBranch]: { ...wl, familyBranch: true },
  [LedgerScope.C1]: { ...wl, ...candidateArms },
  [LedgerScope.Wl2]: wl2,
  [LedgerScope.Wl2FamilyBeforeLast]: { ...wl2, familyBeforeLast: true },
  [LedgerScope.C2FamilyBeforeLast]: {
    ...l4w,
    ...candidateArms,
    prepIdentity: true,
    familyBeforeLast: true,
  },
  [LedgerScope.C2]: m,
  [LedgerScope.M]: m,
  [LedgerScope.MBroad]: { ...mArms, lastWriteBroad: true },
  [LedgerScope.MCommandPaths]: { ...m, commandPaths: true },
  [LedgerScope.MProvenPush]: { ...m, provenPush: true },
  [LedgerScope.M2]: m2,
  [LedgerScope.M2Wrapper]: m3,
  [LedgerScope.M3]: m3,
  [LedgerScope.M4]: m4,
  [LedgerScope.M5]: m5,
  [LedgerScope.M5OrderedJoin]: m6,
  [LedgerScope.M6]: m6,
  [LedgerScope.M6CodeHostPush]: m7,
  [LedgerScope.M7]: m7,
  [LedgerScope.M7ExitEcho]: m8,
  [LedgerScope.M7HookRewrite]: { ...m7, hookRewrite: true },
  [LedgerScope.M8]: m8,
  [LedgerScope.M9]: m9,
  [LedgerScope.M8E5Broad]: m8Broad,
  [LedgerScope.M8E5Open]: m8Open,
  [LedgerScope.M8E5Middle]: m8Middle,
  [LedgerScope.M8E4]: m8E4,
  [LedgerScope.M10]: m10,
  [LedgerScope.M10PlanPhase]: m10PlanPhase,
  [LedgerScope.M10PlanPhaseFamily]: m10PlanPhaseFamily,
  [LedgerScope.M10PlanPhasePath]: m10PlanPhasePath,
  [LedgerScope.M11]: m11,
  [LedgerScope.M11PrWrites]: m11PrWrites,
  [LedgerScope.M12]: m12,
  [LedgerScope.M12EvenSplit]: m12EvenSplit,
  [LedgerScope.M13TruncatedHead]: m13TruncatedHead,
  [LedgerScope.M12E5Middle]: m12Middle,
  [LedgerScope.M12E5MiddleA]: m12MiddleA,
  [LedgerScope.M12E5Open]: m12Open,
  [LedgerScope.M12HookChained]: m12HookChained,
  [LedgerScope.M12E5Signal]: m12Signal,
  [LedgerScope.M12E5SignalFiles]: m12SignalFiles,
  [LedgerScope.M12DirJoin]: m12DirJoin,
  [LedgerScope.M12DirJoinCd]: { ...m12, cdJoin: true },
  [LedgerScope.M12DirJoinDepth]: { ...m12, depthJoin: true },
  [LedgerScope.M12DirJoinGitConfig]: { ...m12, gitConfigCommit: true },
  [LedgerScope.M12DirJoinMiddleA]: m12DirJoinMiddleA,
  [LedgerScope.M13]: m13,
  [LedgerScope.M13E5Middle]: m13Middle,
  [LedgerScope.M13E5MiddleA]: m13MiddleA,
  [LedgerScope.M13E5Open]: m13Open,
  [LedgerScope.M13E5Signal]: m13Signal,
  [LedgerScope.M13E5SignalFiles]: { ...m13Signal, e5SignalFiles: true },
  [LedgerScope.M13HookRewrite]: { ...m13, hookRewrite: true },
  [LedgerScope.M13HookChained]: m13HookChained,
  [LedgerScope.M13EvenSplit]: { ...m13, evenSplit: true },
  [LedgerScope.M13DirJoinCd]: { ...m13, cdJoin: true },
  [LedgerScope.M13DirJoinGitConfig]: { ...m13, gitConfigCommit: true },
  [LedgerScope.MCommandPathsBroad]: {
    ...mArms,
    lastWriteBroad: true,
    commandPaths: true,
  },
  [LedgerScope.C1Narrow]: { ...l4w, ...candidateArms },
  [LedgerScope.C1Identity]: { ...wl, ...candidateArms, prepIdentity: true },
  [LedgerScope.C1NarrowIdentity]: {
    ...l4w,
    ...candidateArms,
    prepIdentity: true,
  },
  [LedgerScope.L4WorkdirFamilyBranch]: { ...l4w, familyBranch: true },
  [LedgerScope.L4WorkdirDocumentEarly]: { ...l4w, ...earlyPhase },
  [LedgerScope.L4WorkdirCommit]: { ...l4w, commitIdentity: true },
  [LedgerScope.L3LastWriteReads]: l4,
  [LedgerScope.L4]: l4,
  [LedgerScope.L4DocumentPhase]: { ...l4, documentPhase: true },
  [LedgerScope.L4Commit]: { ...l4, commitIdentity: true },
  [LedgerScope.L4Workdir]: l4w,
  [LedgerScope.L1DirFenceDoc]: {
    ...l1,
    dirResolve: true,
    gapJoin: true,
    crossTask: true,
    assignedDocument: true,
  },
  [LedgerScope.L1DirFence]: {
    ...l1,
    dirResolve: true,
    gapJoin: true,
    crossTask: true,
  },
  [LedgerScope.StrictReceipts]: {
    ...strict,
    mergeWrites: true,
    delayedReceipts: true,
  },
};
export const ledgerScope = fixedLedgerScope();
export const receiptFeatures: Features = scopeFeatures[ledgerScope] ?? {};

function fixedLedgerScope(): LedgerScope {
  return LedgerScope.M13;
}

export function featuresForScope(scope: LedgerScope): Features {
  return scopeFeatures[scope] ?? {};
}

import type { ChildProcess } from "node:child_process";
import type { ElectronApplication, Page } from "@playwright/test";
import type { MockCloudServer } from "./mock-cloud-server";
import type { ContentViolation, RelationCounts } from "./soak-cloud-content";
import type { PageReadTimeoutPhaseCounts } from "./soak-page-read";

export type Mode = "clean" | "dbkill" | "appkill";

export type SoakOptions = {
  cycles: number;
  mode: Mode;
  out: string;
  snapshot: string;
  drainBudgetMs: number;
  workRoot: string;
  loadGateMax: number;
};

export type OutboxDepths = {
  pending: number;
  deadLettered: number;
  invocationPending: number;
};

export type PageReadStats = {
  ok: number;
  errors: number;
  timeouts: number;
  empty: number;
  short: number;
  expectedTotal: number | null;
  shortestTotal: number | null;
  latenciesMs: number[];
  rendererLatenciesMs: number[];
  dispatchLatenciesMs: number[];
  dispatchUnmeasured: number;
  timeoutDispatchLatenciesMs: number[];
  timeoutDispatchUnmeasured: number;
  timeoutPhases: PageReadTimeoutPhaseCounts;
};

export type PageReadGrade = {
  outcome: "ok" | "empty" | "short" | "malformed";
  itemCount: number | null;
  total: number | null;
};

export type AuthBlobs = {
  sessionFile: string;
  signingKeysFile: string;
};

export type LaunchedSoakApp = {
  app: ElectronApplication;
  page: Page;
  oomHits: Set<string>;
  child: ChildProcess;
};

export type CycleRecord = {
  cycle: number;
  mode: Mode;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  loadAvgStart: number;
  loadAvgEnd: number;
  outboxStart: number;
  outboxEnd: number;
  outboxDeadLetteredEnd: number;
  invocationOutboxStart: number;
  invocationOutboxEnd: number;
  baselineSessionCount: number;
  localSessionCount: number;
  syncedSessionCount: number;
  lostSessionCount: number;
  lostSessionSample: string[];
  extraSyncedCount: number;
  unknownSyncedSample: string[];
  backfilledSyncedCount: number;
  rawSessionReceives: number;
  resendWaste: number;
  maxReceivesForOneSession: number;
  redeliveredSessionCount: number;
  staleRevisionDeliveryCount: number;
  staleRevisionDeliverySample: string[];
  unrevisionedDeliveryCount: number;
  gzipBatches: number;
  identityBatches: number;
  helloCount: number;
  refreshCount: number;
  invocationPartReceives: number;
  componentBatchReceives: number;
  unknownPaths: string[];
  incompleteChunkSessions: string[];
  dbHostKills: number;
  dbHostRecovered: boolean | null;
  appKills: number;
  appRelaunched: boolean | null;
  oomSignatures: string[];
  unexpectedAppExit: boolean;
  monotonicViolations: { atMs: number; from: number; to: number }[];
  drainCompleted: boolean;
  sessionsSyncedPerMinute: number | null;
  pageReads: {
    ok: number;
    errors: number;
    timeouts: number;
    empty: number;
    short: number;
    expectedTotal: number | null;
    shortestTotal: number | null;
    p50Ms: number | null;
    maxMs: number | null;
    rendererP50Ms: number | null;
    rendererMaxMs: number | null;
    dispatchP50Ms: number | null;
    dispatchMaxMs: number | null;
    dispatchMeasured: number;
    dispatchUnmeasured: number;
    timeoutDispatchP50Ms: number | null;
    timeoutDispatchMaxMs: number | null;
    timeoutDispatchMeasured: number;
    timeoutDispatchUnmeasured: number;
    timeoutPhases: PageReadTimeoutPhaseCounts;
  };
  content: {
    deliveredSessions: number;
    relationTotals: RelationCounts;
    violationCount: number;
    violationSample: string[];
    relationDropSessions: string[];
    readBackSessions: number;
    readBackComplete: boolean;
    readBackSampleBodies: number;
    readBackSampleBytes: number;
    readBackSampleTruncated: boolean;
  };
  invariants: {
    noOom: boolean;
    monotonicDrain: boolean;
    noLoss: boolean;
    noDup: boolean;
    readsAnswer: boolean;
    contentIntact: boolean;
    readBackComplete: boolean;
    crashRecovered: boolean | null;
  };
  failReasons: string[];
  notes: string[];
};

export type CycleWorkspace = {
  userDataDir: string;
  dbPath: string;
  artifactsDir: string;
  stdioLogPath: string;
  baseline: string[];
  localSessionIds: string[];
  localSessionsWithEvents: string[];
  startDepths: OutboxDepths;
};

export type CycleContext = {
  cycleIndex: number;
  options: SoakOptions;
  mock: MockCloudServer;
  homes: Record<string, string>;
  workspace: CycleWorkspace;
  startMs: number;
};

export type CycleState = {
  launched: LaunchedSoakApp;
  oomHitSets: Set<string>[];
  pageReads: PageReadStats;
  monotonicViolations: CycleRecord["monotonicViolations"];
  notes: string[];
  failReasons: string[];
  dbHostKills: number;
  dbHostRecovered: boolean | null;
  appKills: number;
  appRelaunched: boolean | null;
  unexpectedAppExit: boolean;
  drainCompleted: boolean;
  lastDepth: number;
};

export type CloudDeliverySummary = {
  syncedSet: Set<string>;
  lost: string[];
  extraSynced: string[];
  backfilled: string[];
  maxReceives: number;
  resendWaste: number;
  cleanDupSessions: [string, number][];
  redeliveredSessionCount: number;
  staleRevisionDeliveries: string[];
  unrevisionedDeliveryCount: number;
};

export type CloudContentSummary = {
  deliveredSessions: number;
  relationTotals: RelationCounts;
  violations: ContentViolation[];
  violationCount: number;
  relationDropSessions: string[];
  readBackSessions: number;
  readBackComplete: boolean;
  readBackSampleBodies: number;
  readBackSampleBytes: number;
  readBackSampleTruncated: boolean;
};

import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import type { Harness, NormalizedSession } from "@repo/lib/harness/types";
import type { HistoricalParseWorkerResumePoint } from "./engine/historical-parse-worker-protocol.js";
import type { OpencodeWithheldSubagentReport } from "./opencode/opencode-withheld-subagents.js";

// biome-ignore lint/performance/noBarrelFile: re-exports the extracted NormalizedSession contract (FEA-2717); collector descriptors below stay local
export * from "@repo/lib/harness/types";

export type SourceImportSnapshot = {
  fingerprint: string | null;
};

type BaseHarnessCollector = {
  key: Harness;
  cacheName: string;
  watchRoots(): string[];
  allowUnscopedSourceAdmission?: boolean;
  watchMatch(filename: string): boolean;
  sourcePathsForWatchEvent?(root: string, filename: string): string[];
  listSources(): string[];
  parse(source: string): Promise<NormalizedSession[]>;
  takeUnreadableParseQuality?(): NormalizedParseQuality | undefined;
};

export type FileHarnessCollector = BaseHarnessCollector & {
  batch?: false;
  sourceRoots?(): string[];
  prepareSourceBatch?(sources: readonly string[]): void | Promise<void>;
  extraMtime?(source: string): number | null;
  replayWorkerLog?(lines: readonly string[]): void;
  sessionIdForSource?(source: string): string | null;
  isBurstArtifactSource?(source: string): boolean;
  zeroSessionParseKey?(): string;
};

export type BatchHarnessCollector = BaseHarnessCollector & {
  batch: true;
  listSourcesForRebuild?(): string[];
  markSourceImported?(source: string, snapshot?: SourceImportSnapshot): boolean;
  resumeAfterForSource?(
    source: string
  ): HistoricalParseWorkerResumePoint | undefined;
  resetIngestState?(): void;
  sourceFingerprint?(source: string): string | null;
  applyParseSideReport?(report: CollectorParseSideReport): Promise<void>;
};

export const CollectorParseScope = {
  Import: "import",
  Rebuild: "rebuild",
} as const;

export type CollectorParseScope =
  (typeof CollectorParseScope)[keyof typeof CollectorParseScope];

export type CollectorParseSideReport = {
  withheldOpencodeSubagents?: OpencodeWithheldSubagentReport;
  droppedSessions?: number;
  resumeAfter?: HistoricalParseWorkerResumePoint;
  scope?: CollectorParseScope;
  sourcePath?: string;
};

export type HarnessCollector = FileHarnessCollector | BatchHarnessCollector;

export function narrowHarness(collector: HarnessCollector): {
  fileCollector: FileHarnessCollector | undefined;
  batchCollector: BatchHarnessCollector | undefined;
} {
  return collector.batch
    ? { fileCollector: undefined, batchCollector: collector }
    : { fileCollector: collector, batchCollector: undefined };
}

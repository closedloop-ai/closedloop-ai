export declare const TOOLING_PARTITION: "tooling";

export type ToolingReachLedgerEntry = {
  path: string;
  reason: string;
};

export declare const TOOLING_REACH_LEDGER: readonly ToolingReachLedgerEntry[];

export type StaleLedgerEntry = {
  path: string;
  kind: "missingFromSource" | "actuallyExecuted";
};

export type ToolingReachDiff = {
  unledgeredUnreached: string[];
  staleLedgered: StaleLedgerEntry[];
  ledgeredUnreached: string[];
  reconciled: boolean;
  counts: {
    sourceFiles: number;
    executedFiles: number;
    ledgered: number;
    unreached: number;
  };
};

export declare function diffToolingReach(
  ledger: readonly ToolingReachLedgerEntry[],
  sourceFiles: readonly string[],
  executedFiles: readonly string[]
): ToolingReachDiff;

export declare function formatToolingReachGap(diff: ToolingReachDiff): string[];

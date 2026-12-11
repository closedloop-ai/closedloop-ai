import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import type { Harness } from "../types.js";
import type { HistoricalParseResult } from "./historical-parse-source.js";
import type { HistoricalParseWorkerResumePoint } from "./historical-parse-worker-protocol.js";

export type HistoricalParseRunner = {
  parseSource(
    collectorKey: Harness,
    source: string,
    onDispatch?: () => void,
    resumeAfter?: HistoricalParseWorkerResumePoint,
    parsePolicy?: ParsePolicy
  ): Promise<HistoricalParseResult>;
  stop(): void;
  abortInFlightParse?(): void;
};

export type AbortableHistoricalParseRunner = HistoricalParseRunner & {
  abortInFlightParse(): void;
};

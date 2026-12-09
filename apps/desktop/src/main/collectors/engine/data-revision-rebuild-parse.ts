import { errorMessage } from "../../diagnostics/component-sync-diagnostics.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import type { Harness, HarnessCollector, NormalizedSession } from "../types.js";
import {
  markRetryable,
  type RebuildOutstanding,
} from "./data-revision-rebuild-outstanding.js";
import type { DataRevisionRebuildSummary } from "./data-revision-rebuild-summary.js";
import { isHistoricalParseWorkerParserOutputError } from "./historical-parse-worker-protocol.js";
import { reportUnrecognizedEntrypoints } from "./unrecognized-entrypoint-log.js";

export type DataRevisionParseSource = (
  collector: HarnessCollector,
  source: string,
  parsePolicy?: ParsePolicy
) => Promise<NormalizedSession[]>;

export const DataRevisionSourceParseResultKind = {
  ParserOutputError: "parser_output_error",
  Retry: "retry",
  Sessions: "sessions",
} as const;

export type DataRevisionSourceParseResult =
  | {
      kind: typeof DataRevisionSourceParseResultKind.Sessions;
      sessions: NormalizedSession[];
    }
  | {
      kind:
        | typeof DataRevisionSourceParseResultKind.ParserOutputError
        | typeof DataRevisionSourceParseResultKind.Retry;
      error: unknown;
    };

export async function parseDataRevisionSource(
  collector: HarnessCollector,
  source: string,
  parseSource: DataRevisionParseSource,
  log: (message: string) => void
): Promise<DataRevisionSourceParseResult> {
  try {
    const sessions = await parseSource(collector, source);
    reportUnrecognizedEntrypoints(sessions, log);
    return {
      kind: DataRevisionSourceParseResultKind.Sessions,
      sessions,
    };
  } catch (error) {
    return {
      kind: isHistoricalParseWorkerParserOutputError(error)
        ? DataRevisionSourceParseResultKind.ParserOutputError
        : DataRevisionSourceParseResultKind.Retry,
      error,
    };
  }
}

export function handleMappedSourceParseFailure(
  harness: Harness,
  sessionId: string,
  parsed: Exclude<
    DataRevisionSourceParseResult,
    { kind: typeof DataRevisionSourceParseResultKind.Sessions }
  >,
  pending: Set<string>,
  summary: DataRevisionRebuildSummary,
  outstanding: RebuildOutstanding,
  log: (message: string) => void
): void {
  pending.delete(sessionId);
  if (parsed.kind !== DataRevisionSourceParseResultKind.ParserOutputError) {
    summary.errors += 1;
    markRetryable(outstanding, sessionId);
    return;
  }
  summary.parseErrors++;
  outstanding.parserOutputFallbackIds.add(sessionId);
  log(
    `data-revision rebuild [${harness}]: parseError=${sessionId} ${errorMessage(parsed.error)}`
  );
}

export function handleUnmappedSourceParseFailure(
  harness: Harness,
  parsed: Exclude<
    DataRevisionSourceParseResult,
    { kind: typeof DataRevisionSourceParseResultKind.Sessions }
  >,
  pending: Set<string>,
  unmappedParserErrorPending: Set<string>,
  unmappedSourcePresentRetryPending: Set<string>,
  log: (message: string) => void,
  summary: DataRevisionRebuildSummary
): void {
  if (parsed.kind === DataRevisionSourceParseResultKind.ParserOutputError) {
    addPendingSessionIds(unmappedParserErrorPending, pending);
    log(
      `data-revision rebuild [${harness}]: parseError=unmapped-source ${errorMessage(parsed.error)}`
    );
    return;
  }
  summary.errors += 1;
  addPendingSessionIds(unmappedSourcePresentRetryPending, pending);
}

function addPendingSessionIds(target: Set<string>, pending: Set<string>): void {
  for (const sessionId of pending) {
    target.add(sessionId);
  }
}

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {
  collectCodexUsageIdentities,
  parseCodexRollout,
} from "@repo/lib/harness/codex/parse-codex";
import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import {
  addStorageTokenCounts,
  InvalidTokenCountError,
} from "@repo/lib/harness/token-counts";
import type { NormalizedSession } from "@repo/lib/harness/types";
import { codexBurstWindowMs } from "../../../shared/codex-burst-window.js";
import { effectiveParsePolicy } from "../../parse-policy/effective-parse-policy.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import { foldChildParseQuality } from "../engine/parse-quality-scan.js";
import { stampFileCreatedAt } from "../file-created-at.js";
import {
  findWorkflowJournals,
  scanWorkflowJournal,
  type WorkflowScanResult,
} from "../parsing/codex-workflow-scanner.js";
import { sessionIdFromRolloutPath } from "./codex-home.js";

// biome-ignore lint/performance/noBarrelFile: preserves the module's public `classify` export after the core moved to @repo/lib/harness (FEA-2717)
export {
  type Classified,
  classify,
} from "@repo/lib/harness/codex/parse-codex";

function safeEnv(name: string): string | null {
  const value = process.env[name];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export type ParseRolloutFileOptions = {
  mergeWorkflowJournalTokens?: boolean;
  replayedUsageIdentities?: ReadonlySet<string>;
  onUnreadableParse?: (quality: NormalizedParseQuality) => void;
  parsePolicy?: ParsePolicy;
};

async function mergeWorkflowJournalTokens(
  filePath: string,
  session: NormalizedSession
): Promise<void> {
  const sessionDir = path.dirname(filePath);
  const workflowJournals = findWorkflowJournals(sessionDir);
  for (const wfPath of workflowJournals) {
    try {
      const wfResult = await scanWorkflowJournal(wfPath);
      if (session.parseQuality) {
        foldChildParseQuality(session.parseQuality, wfResult);
      }
      if (wfResult.entries.length === 0) {
        continue;
      }
      foldWorkflowJournalSpend(session, wfResult);
    } catch (error) {
      if (error instanceof InvalidTokenCountError) {
        throw error;
      }
    }
  }
}

export async function parseRolloutFile(
  filePath: string,
  options: ParseRolloutFileOptions = {}
): Promise<NormalizedSession | null> {
  const sessionId = sessionIdFromRolloutPath(filePath);

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  const session = await parseCodexRollout(rl, {
    sessionId,
    burstRecordMin: codexBurstRecordMin(),
    burstWindowMs: codexBurstWindowMs(),
    replayedUsageIdentities: options.replayedUsageIdentities,
    attributionEvidence: (options.parsePolicy ?? effectiveParsePolicy())
      .attributionEvidence,
    ...(options.onUnreadableParse
      ? { onUnreadableParse: options.onUnreadableParse }
      : {}),
  });
  if (!session) {
    return null;
  }

  if (options.mergeWorkflowJournalTokens !== false) {
    await mergeWorkflowJournalTokens(filePath, session);
  }

  try {
    const fileStats = fs.statSync(filePath);
    session.fileModifiedAt = fileStats.mtimeMs;
    stampFileCreatedAt(session, fileStats);
  } catch {}

  return session;
}

export async function collectRolloutUsageSnapshotIdentities(
  filePath: string
): Promise<Set<string>> {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  try {
    return await collectCodexUsageIdentities(rl);
  } finally {
    rl.close();
  }
}

export function codexBurstRecordMin(): number {
  return Number(safeEnv("SYMPHONY_CODEX_BURST_RECORD_MIN") ?? "20");
}

export function codexZeroSessionParseKey(): string {
  return `burst:${codexBurstRecordMin()}:${codexBurstWindowMs()}`;
}

function foldWorkflowJournalSpend(
  session: NormalizedSession,
  wfResult: WorkflowScanResult
): void {
  const workflowKey = "workflow-agent";
  const existing = session.tokensByModel[workflowKey];
  session.tokensByModel[workflowKey] = {
    input: addStorageTokenCounts(
      existing?.input ?? 0,
      wfResult.totalInput,
      "workflow_input_tokens"
    ),
    output: addStorageTokenCounts(
      existing?.output ?? 0,
      wfResult.totalOutput,
      "workflow_output_tokens"
    ),
    cacheRead: addStorageTokenCounts(
      existing?.cacheRead ?? 0,
      wfResult.totalCacheRead,
      "workflow_cache_read_tokens"
    ),
    cacheWrite: addStorageTokenCounts(
      existing?.cacheWrite ?? 0,
      wfResult.totalCacheWrite,
      "workflow_cache_write_tokens"
    ),
  };
  if (!session.startedAt) {
    return;
  }
  session.tokenSeries.push({
    timestamp: session.startedAt,
    model: workflowKey,
    input: wfResult.totalInput,
    output: wfResult.totalOutput,
    cacheRead: wfResult.totalCacheRead,
    cacheWrite: wfResult.totalCacheWrite,
    inferred: true,
  });
}

import { clampStorageTokenCount } from "../../cost/token-counts.js";
import {
  computeUnifiedDiffDelta,
  countDiffFiles,
} from "../parsing/parser-utils.js";
import type { NormalizedDiffStats } from "../types.js";
import { describeOpencodeCell } from "./opencode-parse-failure.js";

type DiffStatsSourceRow = Record<string, unknown>;

export type OpencodePatchDiffTotals = {
  added: number;
  removed: number;
  filesChanged: number;
};

type SummaryCounts = {
  adds: number;
  dels: number;
  files: number;
};

/**
 * Read one `summary_*` column as a non-negative safe integer, or `null` when the
 * cell is present but unusable (reported to `report`).
 *
 * A FALSY cell (`null`, `undefined`, `0`, `""`, `0n`) — or a string that is blank
 * once trimmed — reads as `0`, preserving the pre-ISS-5238 `Number(cell || 0)`
 * semantics for the legitimately-empty case. Everything else is validated by
 * `clampStorageTokenCount` — the canonical storage-counter reader — whose
 * `clamped` flag is used here as "this cell is not a count", NOT as a licence to
 * persist the clamped `0`.
 */
function readSummaryCount(
  value: unknown,
  field: string,
  report: (message: string) => void
): number | null {
  if (!value) {
    return 0;
  }
  if (typeof value === "string" && value.trim().length === 0) {
    return 0;
  }
  const read = clampStorageTokenCount(value, field);
  if (read.clamped) {
    report(
      `${field} is not a non-negative integer (${describeOpencodeCell(value)}); ignoring the summary_* diff columns and falling back to patch-accumulated diff stats`
    );
    return null;
  }
  return read.value;
}

function readSummaryCounts(
  sessionRow: DiffStatsSourceRow,
  report: (message: string) => void
): SummaryCounts | null {
  const adds = readSummaryCount(
    sessionRow.summary_additions,
    "opencode.session.summary_additions",
    report
  );
  const dels = readSummaryCount(
    sessionRow.summary_deletions,
    "opencode.session.summary_deletions",
    report
  );
  const files = readSummaryCount(
    sessionRow.summary_files,
    "opencode.session.summary_files",
    report
  );
  if (adds === null || dels === null || files === null) {
    return null;
  }
  return { adds, dels, files };
}

function diffStatsFromSummary(
  sessionRow: DiffStatsSourceRow,
  summary: SummaryCounts
): NormalizedDiffStats | null {
  const summaryDiffsRaw = sessionRow.summary_diffs;
  if (typeof summaryDiffsRaw === "string" && summaryDiffsRaw.length > 0) {
    const diffDelta = computeUnifiedDiffDelta(summaryDiffsRaw);
    const diffFiles = countDiffFiles(summaryDiffsRaw);
    const effectiveAdds = summary.adds || diffDelta.add;
    const effectiveDels = summary.dels || diffDelta.del;
    const effectiveFiles = summary.files || diffFiles;
    if (effectiveAdds || effectiveDels || effectiveFiles) {
      return {
        filesChanged: effectiveFiles,
        linesAdded: effectiveAdds,
        linesRemoved: effectiveDels,
      };
    }
    return null;
  }
  if (summary.adds || summary.dels || summary.files) {
    return {
      filesChanged: summary.files,
      linesAdded: summary.adds,
      linesRemoved: summary.dels,
    };
  }
  return null;
}

export function resolveOpencodeDiffStats(
  sessionRow: DiffStatsSourceRow,
  hasSummaryCols: boolean,
  patch: OpencodePatchDiffTotals,
  report: (message: string) => void
): NormalizedDiffStats | null {
  if (hasSummaryCols) {
    const summary = readSummaryCounts(sessionRow, report);
    const fromSummary = summary
      ? diffStatsFromSummary(sessionRow, summary)
      : null;
    if (fromSummary) {
      return fromSummary;
    }
  }
  if (patch.added || patch.removed || patch.filesChanged) {
    return {
      filesChanged: patch.filesChanged,
      linesAdded: patch.added,
      linesRemoved: patch.removed,
    };
  }
  return null;
}

import fs from "node:fs";
import type { ClaudeSubagentTranscriptFile } from "../collectors/claude/claude-home.js";
import {
  listAllTranscriptFiles as listClaudeMainTranscriptFiles,
  listClaudeSubagentTranscriptFiles,
} from "../collectors/claude/claude-home.js";
import { listAllRolloutFiles } from "../collectors/codex/codex-home.js";
import {
  getOpenCodeHome,
  listOpenCodeStoreFiles,
} from "../collectors/opencode/opencode-home.js";
import {
  listOpencodeMaterializedFiles,
  type OpencodeMaterializedFile,
} from "./opencode-materialized-discovery.js";
import {
  classifyEntryPath,
  countDiscoveredSessions,
  createInventoryAccumulator,
  measuredEntries,
  type TranscriptEntryStat,
  type TranscriptInventoryDeps,
  type TranscriptRawStoreFile,
} from "./transcript-byte-inventory-fold.js";
import {
  impairmentAffectsLane,
  type TranscriptByteInventory,
  TranscriptByteLane,
  type TranscriptHarnessEvidence,
  TranscriptHarnessOutcome,
  TranscriptImpairmentReason,
  TranscriptInventoryCompleteness,
  type TranscriptInventoryImpairment,
} from "./transcript-byte-inventory-types.js";
import { discoverTranscriptFilesWithEvidence } from "./transcript-discovery.js";
import {
  countMeasuredHarnesses,
  probeTranscriptHarnesses,
  type TranscriptHarnessProbe,
  type TranscriptHarnessProbeDeps,
} from "./transcript-harness-probe.js";
import {
  type TranscriptFileRef,
  TranscriptSourceHarness,
} from "./transcript-sync-types.js";
import {
  createTranscriptWalkSkipLedger,
  type TranscriptWalkSkipLedger,
} from "./transcript-walk-skip-ledger.js";

export const MAX_INVENTORY_FILES = 20_000;

export function lstatTranscriptEntry(
  sourcePath: string
): TranscriptEntryStat | undefined {
  try {
    const stats = fs.lstatSync(sourcePath);
    return {
      size: stats.size,
      mtimeMs: stats.mtimeMs,
      isSymbolicLink: stats.isSymbolicLink(),
      isFile: stats.isFile(),
      dev: stats.dev,
      ino: stats.ino,
    };
  } catch {
    return undefined;
  }
}

export function capListing<T>(items: readonly T[]): {
  items: T[];
  truncated: number;
} {
  if (items.length <= MAX_INVENTORY_FILES) {
    return { items: [...items], truncated: 0 };
  }
  return {
    items: items.slice(0, MAX_INVENTORY_FILES),
    truncated: items.length - MAX_INVENTORY_FILES,
  };
}

export function buildTranscriptByteInventory(
  refs: readonly TranscriptFileRef[],
  rawStores: readonly TranscriptRawStoreFile[],
  probes: readonly TranscriptHarnessProbe[],
  extraImpairments: readonly TranscriptInventoryImpairment[],
  deps: TranscriptInventoryDeps,
  scanStart: number
): TranscriptByteInventory {
  const accumulator = createInventoryAccumulator();
  const seenPaths = new Set<string>();
  for (const entry of measuredEntries(refs, rawStores)) {
    if (seenPaths.has(entry.sourcePath)) {
      continue;
    }
    seenPaths.add(entry.sourcePath);
    accumulator.absorb(
      entry,
      classifyEntryPath(entry.sourcePath, deps, scanStart)
    );
  }
  const measured = accumulator.result();

  const impairments: TranscriptInventoryImpairment[] = [
    ...probes.flatMap((probe) => probe.impairments),
    ...extraImpairments,
    ...measured.fileImpairments,
  ];
  for (const lane of [TranscriptByteLane.Parse, TranscriptByteLane.Upload]) {
    const harness = measured.precisionLostAt[lane];
    if (!harness) {
      continue;
    }
    impairments.push({
      reason: TranscriptImpairmentReason.TotalExceedsPrecision,
      harness,
      lane,
    });
  }

  const completenessForLane = (lane: TranscriptByteLane) =>
    completenessFor(
      countMeasuredHarnesses(probes, lane),
      impairments.filter((impairment) =>
        impairmentAffectsLane(impairment, lane)
      ).length
    );

  return {
    inventoryRevision: deps.nextRevision(),
    parseCompleteness: completenessForLane(TranscriptByteLane.Parse),
    uploadCompleteness: completenessForLane(TranscriptByteLane.Upload),
    evidence: probes.map(
      (probe): TranscriptHarnessEvidence => ({
        harness: probe.harness,
        outcome: probe.outcome,
      })
    ),
    impairments,
    enumeratedHarnesses: probes
      .filter((probe) => probe.outcome !== TranscriptHarnessOutcome.Disabled)
      .map((probe) => probe.harness),
    discoveredBytes: measured.discoveredBytes,
    eligibleParseBytes: measured.eligibleParseBytes,
    excludedBytes: measured.excludedBytes,
    exclusionsByReason: measured.exclusionsByReason,
    physicalBytes: measured.physicalBytes,
    attributableRawBytes: measured.attributableRawBytes,
    eligibleFiles: measured.eligibleFiles,
    sessionsByHarness: countDiscoveredSessions(refs),
    uploadExclusionsByReason: measured.uploadExclusionsByReason,
  };
}

export type TranscriptCollectionDeps = TranscriptInventoryDeps & {
  now: () => number;
  discover: typeof discoverTranscriptFilesWithEvidence;
  probeHarnesses: (
    stateDir: string,
    probeOverrides?: Partial<TranscriptHarnessProbeDeps>
  ) => TranscriptHarnessProbe[];
  probeOverrides: Partial<TranscriptHarnessProbeDeps>;
  listClaudeMainFiles: () => string[];
  listClaudeSubagentFiles: () => ClaudeSubagentTranscriptFile[];
  listCodexRolloutFiles: () => string[];
  listOpencodeMaterializedFiles: () => OpencodeMaterializedFile[];
  listOpencodeStoreFiles: () => string[];
};

export function collectTranscriptByteInventory(
  stateDir: string,
  overrides: Partial<TranscriptCollectionDeps> = {}
): TranscriptByteInventory {
  const now = overrides.now ?? Date.now;
  const discover = overrides.discover ?? discoverTranscriptFilesWithEvidence;
  const probeHarnesses = overrides.probeHarnesses ?? probeTranscriptHarnesses;

  const scanStart = now();
  const probes = probeHarnesses(stateDir, overrides.probeOverrides ?? {});

  const disabledHarnesses = new Set(
    probes
      .filter((probe) => probe.outcome === TranscriptHarnessOutcome.Disabled)
      .map((probe) => probe.harness)
  );

  const extraImpairments: TranscriptInventoryImpairment[] = [];
  const walkSkips = createTranscriptWalkSkipLedger();
  const { listOpencodeStoreFiles, ...discoveryListers } = cappedListers(
    overrides,
    stateDir,
    extraImpairments,
    disabledHarnesses,
    walkSkips
  );
  const discovered = discover(discoveryListers);
  const rawStores = listOpencodeStoreFiles().map(
    (sourcePath): TranscriptRawStoreFile => ({
      harness: TranscriptSourceHarness.OpenCode,
      sourcePath,
    })
  );
  if (discovered.orphanCount > 0) {
    extraImpairments.push({
      reason: TranscriptImpairmentReason.CodexLinkageTruncated,
      harness: TranscriptSourceHarness.Codex,
      count: discovered.orphanCount,
    });
  }
  extraImpairments.push(...walkSkips.impairments());

  return buildTranscriptByteInventory(
    discovered.refs,
    rawStores,
    probes,
    extraImpairments,
    {
      lstatEntry: overrides.lstatEntry ?? lstatTranscriptEntry,
      nextRevision: overrides.nextRevision ?? mintInventoryRevision,
    },
    scanStart
  );
}

let lastMintedRevision = 0;

export function mintInventoryRevision(): number {
  lastMintedRevision += 1;
  return lastMintedRevision;
}

function completenessFor(
  measured: number,
  impairedCount: number
): TranscriptInventoryCompleteness {
  if (impairedCount === 0) {
    return TranscriptInventoryCompleteness.Complete;
  }
  if (measured === 0) {
    return TranscriptInventoryCompleteness.Unavailable;
  }
  return TranscriptInventoryCompleteness.Partial;
}

function cappedListers(
  overrides: Partial<TranscriptCollectionDeps>,
  stateDir: string,
  capImpairments: TranscriptInventoryImpairment[],
  disabledHarnesses: ReadonlySet<TranscriptSourceHarness>,
  walkSkips: TranscriptWalkSkipLedger
): {
  listClaudeMainFiles: () => string[];
  listClaudeSubagentFiles: () => ClaudeSubagentTranscriptFile[];
  listCodexRolloutFiles: () => string[];
  listOpencodeMaterializedFiles: () => OpencodeMaterializedFile[];
  listOpencodeStoreFiles: () => string[];
} {
  const cap = <T>(
    lister: () => T[],
    harness: TranscriptSourceHarness,
    lane?: TranscriptByteLane
  ) => {
    if (disabledHarnesses.has(harness)) {
      return () => [];
    }
    return () => {
      const { items, truncated } = capListing(lister());
      if (truncated > 0) {
        capImpairments.push({
          reason: TranscriptImpairmentReason.InputCapTruncated,
          harness,
          count: truncated,
          ...(lane ? { lane } : {}),
        });
      }
      return items;
    };
  };
  const claudeSkips = {
    onSkip: walkSkips.sinkFor(TranscriptSourceHarness.Claude),
  };
  const codexSkips = {
    onSkip: walkSkips.sinkFor(TranscriptSourceHarness.Codex),
  };
  const opencodeSkips = {
    onSkip: walkSkips.sinkFor(
      TranscriptSourceHarness.OpenCode,
      TranscriptByteLane.Upload
    ),
  };
  const openCodeHome =
    overrides.probeOverrides?.openCodeHome ?? getOpenCodeHome;
  return {
    listClaudeMainFiles: cap(
      overrides.listClaudeMainFiles ??
        (() => listClaudeMainTranscriptFiles(claudeSkips)),
      TranscriptSourceHarness.Claude
    ),
    listClaudeSubagentFiles: cap(
      overrides.listClaudeSubagentFiles ??
        (() => listClaudeSubagentTranscriptFiles(claudeSkips)),
      TranscriptSourceHarness.Claude
    ),
    listCodexRolloutFiles: cap(
      overrides.listCodexRolloutFiles ??
        (() => listAllRolloutFiles(codexSkips)),
      TranscriptSourceHarness.Codex
    ),
    listOpencodeMaterializedFiles: cap(
      overrides.listOpencodeMaterializedFiles ??
        (() => listOpencodeMaterializedFiles(stateDir, opencodeSkips)),
      TranscriptSourceHarness.OpenCode,
      TranscriptByteLane.Upload
    ),
    listOpencodeStoreFiles: cap(
      overrides.listOpencodeStoreFiles ??
        (() => listOpenCodeStoreFiles(openCodeHome())),
      TranscriptSourceHarness.OpenCode,
      TranscriptByteLane.Parse
    ),
  };
}

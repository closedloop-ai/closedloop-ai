import type { Harness } from "@repo/lib/harness/types";
import {
  abbreviateHomePath,
  checkFilePresence,
  checkPathReadable,
  type HarnessScanRoot,
} from "../collectors/engine/file-access-probe.js";
import { harnessScanRoots } from "../collectors/engine/harness-scan-roots.js";
import {
  getOpenCodeDbPath,
  getOpenCodeHome,
} from "../collectors/opencode/opencode-home.js";
import { PathReadability } from "../util/path-readability.js";
import { opencodeMaterializedRoot } from "./opencode-materializer.js";
import {
  impairmentAffectsLane,
  TranscriptByteLane,
  TranscriptHarnessOutcome,
  TranscriptImpairmentReason,
  type TranscriptInventoryImpairment,
} from "./transcript-byte-inventory-types.js";
import { TranscriptSourceHarness } from "./transcript-sync-types.js";

export const ARCHIVE_CAPABLE_HARNESSES: readonly TranscriptSourceHarness[] = [
  TranscriptSourceHarness.Claude,
  TranscriptSourceHarness.Codex,
  TranscriptSourceHarness.OpenCode,
];

export type TranscriptHarnessProbe = {
  harness: TranscriptSourceHarness;
  outcome: TranscriptHarnessOutcome;
  impairments: readonly TranscriptInventoryImpairment[];
};

export type TranscriptHarnessProbeDeps = {
  checkReadable: (root: string) => PathReadability;
  checkFile: (filePath: string) => PathReadability;
  scanRoots: (
    isEnabled?: (harness: Harness) => boolean
  ) => readonly HarnessScanRoot[];
  isEnabled: (harness: Harness) => boolean;
  openCodeHome: () => string;
  openCodeDbPath: () => string;
  materializedRoot: () => string;
};

export function probeTranscriptHarnesses(
  stateDir: string,
  overrides: Partial<TranscriptHarnessProbeDeps> = {}
): TranscriptHarnessProbe[] {
  const openCodeHome = overrides.openCodeHome ?? getOpenCodeHome;
  const deps: TranscriptHarnessProbeDeps = {
    checkReadable: checkPathReadable,
    checkFile: checkFilePresence,
    scanRoots: harnessScanRoots,
    isEnabled: () => true,
    openCodeHome,
    openCodeDbPath: () => getOpenCodeDbPath(openCodeHome()),
    materializedRoot: () => opencodeMaterializedRoot(stateDir),
    ...overrides,
  };
  const rootsByHarness = new Map<string, readonly string[]>();
  for (const entry of deps.scanRoots(deps.isEnabled)) {
    rootsByHarness.set(entry.harness, entry.roots);
  }
  return ARCHIVE_CAPABLE_HARNESSES.map((harness) => {
    if (!deps.isEnabled(harness)) {
      return {
        harness,
        outcome: TranscriptHarnessOutcome.Disabled,
        impairments: [],
      };
    }
    if (harness === TranscriptSourceHarness.OpenCode) {
      return probeOpenCode(deps);
    }
    return probeDirectoryRoots(
      harness,
      rootsByHarness.get(harness) ?? [],
      deps
    );
  });
}

export function countMeasuredHarnesses(
  probes: readonly TranscriptHarnessProbe[],
  lane: TranscriptByteLane
): number {
  return probes.filter((probe) => harnessMeasuredForLane(probe, lane)).length;
}

function impairmentForRoot(
  harness: TranscriptSourceHarness,
  root: string,
  verdict: PathReadability
): TranscriptInventoryImpairment | undefined {
  if (verdict === PathReadability.Blocked) {
    return {
      reason: TranscriptImpairmentReason.RootBlocked,
      harness,
      path: abbreviateHomePath(root),
    };
  }
  if (verdict === PathReadability.Unknown) {
    return {
      reason: TranscriptImpairmentReason.RootUnknown,
      harness,
      path: abbreviateHomePath(root),
    };
  }
  return undefined;
}

function probeDirectoryRoots(
  harness: TranscriptSourceHarness,
  roots: readonly string[],
  deps: TranscriptHarnessProbeDeps
): TranscriptHarnessProbe {
  const impairments: TranscriptInventoryImpairment[] = [];
  let readableRoots = 0;
  for (const root of roots) {
    const verdict = deps.checkReadable(root);
    if (verdict === PathReadability.Readable) {
      readableRoots += 1;
    }
    const impairment = impairmentForRoot(harness, root, verdict);
    if (impairment) {
      impairments.push(impairment);
    }
  }
  return {
    harness,
    outcome: outcomeFor(readableRoots, impairments),
    impairments,
  };
}

function probeOpenCode(
  deps: TranscriptHarnessProbeDeps
): TranscriptHarnessProbe {
  const harness = TranscriptSourceHarness.OpenCode;
  const home = deps.openCodeHome();
  const homeVerdict = deps.checkReadable(home);
  if (homeVerdict !== PathReadability.Readable) {
    const impairment = impairmentForRoot(harness, home, homeVerdict);
    return absentOrImpaired(harness, impairment);
  }

  const dbVerdict = deps.checkFile(deps.openCodeDbPath());
  if (dbVerdict !== PathReadability.Readable) {
    const impairment = impairmentForRoot(
      harness,
      deps.openCodeDbPath(),
      dbVerdict
    );
    return absentOrImpaired(harness, impairment);
  }

  const materialized = deps.materializedRoot();
  const materializedVerdict = deps.checkReadable(materialized);
  if (materializedVerdict === PathReadability.Readable) {
    return {
      harness,
      outcome: TranscriptHarnessOutcome.Measured,
      impairments: [],
    };
  }
  if (materializedVerdict === PathReadability.Absent) {
    return {
      harness,
      outcome: TranscriptHarnessOutcome.Impaired,
      impairments: [
        {
          reason: TranscriptImpairmentReason.OpencodeUnmaterialized,
          harness,
          path: abbreviateHomePath(materialized),
          lane: TranscriptByteLane.Upload,
        },
      ],
    };
  }
  const impairment = impairmentForRoot(
    harness,
    materialized,
    materializedVerdict
  );
  return {
    harness,
    outcome: TranscriptHarnessOutcome.Impaired,
    impairments: impairment
      ? [{ ...impairment, lane: TranscriptByteLane.Upload }]
      : [],
  };
}

function absentOrImpaired(
  harness: TranscriptSourceHarness,
  impairment: TranscriptInventoryImpairment | undefined
): TranscriptHarnessProbe {
  if (impairment) {
    return {
      harness,
      outcome: TranscriptHarnessOutcome.Impaired,
      impairments: [impairment],
    };
  }
  return { harness, outcome: TranscriptHarnessOutcome.Absent, impairments: [] };
}

function outcomeFor(
  readableRoots: number,
  impairments: readonly TranscriptInventoryImpairment[]
): TranscriptHarnessOutcome {
  if (impairments.length > 0) {
    return TranscriptHarnessOutcome.Impaired;
  }
  if (readableRoots > 0) {
    return TranscriptHarnessOutcome.Measured;
  }
  return TranscriptHarnessOutcome.Absent;
}

function harnessMeasuredForLane(
  probe: TranscriptHarnessProbe,
  lane: TranscriptByteLane
): boolean {
  if (probe.outcome === TranscriptHarnessOutcome.Measured) {
    return true;
  }
  if (probe.outcome !== TranscriptHarnessOutcome.Impaired) {
    return false;
  }
  return (
    probe.impairments.length > 0 &&
    probe.impairments.every(
      (impairment) => !impairmentAffectsLane(impairment, lane)
    )
  );
}

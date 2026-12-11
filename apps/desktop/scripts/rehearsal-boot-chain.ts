import { z } from "zod";
import type { DataRevisionRebuildSummary } from "../src/main/collectors/engine/data-revision-rebuild-summary.js";
import { createGoldenCollectors } from "../src/main/collectors/golden/golden-collectors.js";
import {
  BUILTIN_TRANSCRIPT_SOURCES,
  type TranscriptSource,
} from "../src/main/collectors/parsing/transcript-sources.js";
import { createPostBootMaintenance } from "../src/main/dashboard/post-boot-maintenance.js";
import { ACTIVITY_SEGMENT_BACKFILL_STORE_OP } from "../src/main/database/activity-segment-backfill-contract.js";
import { ARTIFACT_LINK_BACKFILL_STORE_OP } from "../src/main/database/artifact-link-backfill-contract.js";
import { createDbStoreOps } from "../src/main/database/db-host/db-store-ops.js";
import { DEFINITION_WRITE_BACKFILL_STORE_OP } from "../src/main/database/definition-write-backfill-contract.js";
import { SESSION_LIST_TRACE_BACKFILL_STORE_OP } from "../src/main/database/session-list-trace-maintenance-contract.js";
import { skillShadowInventoryRepairSchema } from "../src/main/database/skill-shadow-inventory-maintenance.js";
import { SKILL_SHADOW_INVENTORY_REPAIR_OP } from "../src/main/database/skill-shadow-inventory-repair-boundary.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  assertBackfillsClean,
  listStagedHarnesses,
  REHEARSAL_BACKFILL,
  type RehearsalBackfill,
  runRehearsalBackfill,
  type StagedHarness,
} from "./rehearsal-build-store.js";

const REHEARSAL_GENERATION = 1;

export const UNSERVED_STORE_OP_VIOLATION =
  "the production post-boot chain invoked a store op the rehearsal does not serve";

type StoreOp = () => Promise<unknown>;

const sessionListTraceResultSchema = z.object({
  failed: z.number(),
  scanned: z.number(),
});
const corpusBackfillResultSchema = z.object({
  errors: z.number(),
  scanned: z.number(),
  captured: z.number(),
});
const definitionWriteResultSchema = z.object({
  errors: z.number(),
  walked: z.number(),
});

export type RehearsalBootChainResult = {
  outcome: DataRevisionRebuildSummary;
  violations: string[];
};

export async function runRehearsalBootChain(options: {
  db: SqliteAgentDatabase;
  stagingDir: string;
  log: (message: string) => void;
}): Promise<RehearsalBootChainResult> {
  const { db, stagingDir, log } = options;
  const storeOps = rehearsalStoreOps(db, stagingDir, log);
  const collectors = createGoldenCollectors(stagingDir);
  const run: {
    outcome: DataRevisionRebuildSummary | null;
    violations: string[];
  } = { outcome: null, violations: [] };
  const { runPostBootMaintenance } = createPostBootMaintenance({
    isMaintenanceActive: () => true,
    setMaintenancePhase: () => undefined,
    agentDatabase: db,
    getCollectors: () => collectors,
    getHistoricalParseRunner: () => null,
    invokeStoreOp: async (name) => {
      const op = storeOps.get(name);
      if (!op) {
        const violation = `${UNSERVED_STORE_OP_VIOLATION}: "${name}" (serve it in scripts/rehearsal-boot-chain.ts)`;
        run.violations.push(violation);
        throw new Error(violation);
      }
      try {
        return await op();
      } catch (error: unknown) {
        run.violations.push(`store op "${name}" failed: ${String(error)}`);
        throw error;
      }
    },
    getWindow: () => null,
    log,
    isDbHostUnderMemoryPressure: () => false,
    cooperativeDelay: () => Promise.resolve(),
    resolveComputeTargetId: () => null,
    reportRebuildOutcome: (summary, failure) => {
      run.outcome = summary;
      if (failure) {
        run.violations.push(
          `data-revision rebuild failed: ${String(failure.error)}`
        );
      }
    },
  });
  await runPostBootMaintenance(REHEARSAL_GENERATION);
  if (run.outcome === null) {
    throw new Error(
      `the production post-boot chain never reported a data-revision rebuild:\n - ${run.violations.join("\n - ")}`
    );
  }
  return { outcome: run.outcome, violations: run.violations };
}

function rehearsalStoreOps(
  db: SqliteAgentDatabase,
  stagingDir: string,
  log: (message: string) => void
): Map<string, StoreOp> {
  const stagedSources = listStagedHarnesses(stagingDir).map((staged) =>
    stagedTranscriptSource(stagingDir, staged)
  );
  const productionBody = (
    name: string,
    transcriptSources: TranscriptSource[] = stagedSources
  ): Promise<unknown> => {
    const production = createDbStoreOps({ log, transcriptSources });
    if (!Object.hasOwn(production, name)) {
      throw new Error(`createDbStoreOps no longer registers "${name}"`);
    }
    return production[name](db, []);
  };
  const corpusBackfill =
    (name: string, backfill: RehearsalBackfill): StoreOp =>
    async () => {
      const result = await runRehearsalBackfill(
        db,
        stagingDir,
        log,
        backfill,
        async (_db, _log, staged) =>
          corpusBackfillResultSchema.parse(
            await productionBody(name, [
              stagedTranscriptSource(stagingDir, staged),
            ])
          )
      );
      assertBackfillsClean(result);
      return result;
    };
  return new Map<string, StoreOp>([
    [
      SKILL_SHADOW_INVENTORY_REPAIR_OP,
      async () => {
        const result = skillShadowInventoryRepairSchema.parse(
          await productionBody(SKILL_SHADOW_INVENTORY_REPAIR_OP)
        );
        if (result.failed) {
          throw new Error("skill-shadow inventory repair failed");
        }
        return result;
      },
    ],
    [
      SESSION_LIST_TRACE_BACKFILL_STORE_OP,
      async () => {
        const result = sessionListTraceResultSchema.parse(
          await productionBody(SESSION_LIST_TRACE_BACKFILL_STORE_OP)
        );
        if (result.failed > 0) {
          throw new Error(
            `session-list trace repair failed for ${result.failed} of ${result.scanned} scanned session(s)`
          );
        }
        return result;
      },
    ],
    [
      ARTIFACT_LINK_BACKFILL_STORE_OP,
      corpusBackfill(
        ARTIFACT_LINK_BACKFILL_STORE_OP,
        REHEARSAL_BACKFILL.ArtifactLinks
      ),
    ],
    [
      ACTIVITY_SEGMENT_BACKFILL_STORE_OP,
      corpusBackfill(
        ACTIVITY_SEGMENT_BACKFILL_STORE_OP,
        REHEARSAL_BACKFILL.ActivitySegments
      ),
    ],
    [
      DEFINITION_WRITE_BACKFILL_STORE_OP,
      async () => {
        const raw = await productionBody(DEFINITION_WRITE_BACKFILL_STORE_OP);
        const result = definitionWriteResultSchema.parse(raw);
        assertBackfillsClean({ errors: result.errors, scanned: result.walked });
        return raw;
      },
    ],
  ]);
}

function stagedTranscriptSource(
  stagingDir: string,
  staged: StagedHarness
): TranscriptSource {
  const builtin = BUILTIN_TRANSCRIPT_SOURCES.find(
    (candidate) => candidate.harness === staged.harness
  );
  if (!builtin) {
    throw new Error(`no built-in transcript source for ${staged.harness}`);
  }
  return {
    harness: staged.harness,
    listFiles: () => staged.files,
    sessionIdFromPath: staged.sessionIdFromPath,
    parse: builtin.parse,
    sourceRoots: () => [stagingDir],
  };
}

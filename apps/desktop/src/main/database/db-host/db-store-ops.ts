import { z } from "zod";
import { backfillActivitySegmentsFromTranscripts } from "../../collectors/parsing/activity-segment-backfill.js";
import { backfillArtifactLinksFromTranscripts } from "../../collectors/parsing/artifact-link-backfill.js";
import { backfillDefinitionWriteHashes } from "../../collectors/parsing/definition-write-backfill.js";
import type { TranscriptSource } from "../../collectors/parsing/transcript-sources.js";
import {
  applyDiscoveredDefinitions,
  collectDefinitionContentFromDefaults,
} from "../../packs/definition-content-collector.js";
import {
  type DefinitionApplyContext,
  resolveDefinitionRoots,
} from "../../packs/definition-discovery.js";
import {
  projectPluginInventory,
  runPackScanPostSteps,
} from "../../packs/pack-scan-post-steps.js";
import type { DefinitionWire } from "../../packs/pack-scan-worker-protocol.js";
import {
  applyPackScan,
  getRecentProjectRoots,
  type PackScanComputeResult,
  runPackScanner,
} from "../../packs/pack-scanner.js";
import {
  extractPlansFromPlansDir,
  upsertPlans,
} from "../../plans/plan-store.js";
import { ACTIVITY_SEGMENT_BACKFILL_STORE_OP } from "../activity-segment-backfill-contract.js";
import { ARTIFACT_LINK_BACKFILL_STORE_OP } from "../artifact-link-backfill-contract.js";
import {
  countPendingAttributionEvidenceResend,
  recordAttributionEvidenceResendDelivery,
  resendAttributionEvidenceWindow,
} from "../attribution-evidence-resend.js";
import {
  ATTRIBUTION_EVIDENCE_RESEND_DELIVERY_STORE_OP,
  ATTRIBUTION_EVIDENCE_RESEND_PENDING_STORE_OP,
  ATTRIBUTION_EVIDENCE_RESEND_STORE_OP,
} from "../attribution-evidence-resend-contract.js";
import { DEFINITION_WRITE_BACKFILL_STORE_OP } from "../definition-write-backfill-contract.js";
import { backfillSessionListTraceProjections } from "../session-list-trace-maintenance.js";
import { SESSION_LIST_TRACE_BACKFILL_STORE_OP } from "../session-list-trace-maintenance-contract.js";
import { repairSkillShadowedCommandInventory } from "../skill-shadow-inventory-maintenance.js";
import type { SqliteAgentDatabase } from "../sqlite.js";
import type { DbHostStoreOpRegistry } from "./db-host-store-op-registry.js";
import { yieldDbHostLoopUnderMemoryPressure } from "./yield-db-host-loop.js";

export type DbStoreOpsDeps = {
  log: (message: string) => void;
  transcriptSources?: TranscriptSource[];
};

export function createDbStoreOps(deps: DbStoreOpsDeps): DbHostStoreOpRegistry {
  const childLog = deps.log;
  const storeOps: Record<
    string,
    (db: SqliteAgentDatabase, args: unknown[]) => Promise<unknown>
  > = {
    [ARTIFACT_LINK_BACKFILL_STORE_OP]: (db) =>
      backfillArtifactLinksFromTranscripts(db.prisma, {
        log: childLog,
        cooperativeDelay: () =>
          yieldDbHostLoopUnderMemoryPressure({ log: childLog }),
        transcriptSources: deps.transcriptSources,
      }),
    "skillShadowInventory.repair": (db) =>
      repairSkillShadowedCommandInventory(db.prisma, childLog),
    [ACTIVITY_SEGMENT_BACKFILL_STORE_OP]: (db) =>
      backfillActivitySegmentsFromTranscripts(db.prisma, {
        log: childLog,
        cooperativeDelay: () =>
          yieldDbHostLoopUnderMemoryPressure({ log: childLog }),
        transcriptSources: deps.transcriptSources,
      }),
    [ATTRIBUTION_EVIDENCE_RESEND_STORE_OP]: async (db, args) =>
      await resendAttributionEvidenceWindow(db.prisma, {
        windowEnd: z.iso.datetime().parse(args[0]),
        runId: z.string().min(1).parse(args[1]),
        log: childLog,
      }),
    [ATTRIBUTION_EVIDENCE_RESEND_PENDING_STORE_OP]: async (db, args) =>
      await countPendingAttributionEvidenceResend(db.prisma, {
        windowEnd: z.iso.datetime().parse(args[0]),
        sourceKeys: z.array(z.string()).parse(args[1]),
      }),
    [ATTRIBUTION_EVIDENCE_RESEND_DELIVERY_STORE_OP]: async (db, args) =>
      await recordAttributionEvidenceResendDelivery(db.prisma, {
        runId: z.string().min(1).parse(args[0]),
        confirmBefore: z.iso.datetime().parse(args[1]),
      }),
    [SESSION_LIST_TRACE_BACKFILL_STORE_OP]: (db) =>
      backfillSessionListTraceProjections(db.prisma, {
        log: childLog,
        cooperativeDelay: () =>
          yieldDbHostLoopUnderMemoryPressure({ log: childLog }),
      }),
    [DEFINITION_WRITE_BACKFILL_STORE_OP]: (db) =>
      backfillDefinitionWriteHashes(db.prisma, {
        log: childLog,
        cooperativeDelay: () =>
          yieldDbHostLoopUnderMemoryPressure({ log: childLog }),
        transcriptSources: deps.transcriptSources,
      }),
    "packScanner.run": async (db) => {
      const summary = await runPackScanner(db.prisma);
      await runPackScanPostSteps(db.prisma);
      return summary;
    },
    "packScanner.recentRoots": (db) => getRecentProjectRoots(db.prisma),
    "packScanner.apply": async (db, args) => {
      const compute = args[0] as PackScanComputeResult;
      const scanStartedAt = args[1] as string;
      const summary = await applyPackScan(db.prisma, compute, scanStartedAt);
      await runPackScanPostSteps(db.prisma, { skipDefinitionContent: true });
      return summary;
    },
    "packScanner.definitionRoots": async (db) =>
      resolveDefinitionRoots(await getRecentProjectRoots(db.prisma)),
    "packScanner.applyDefinitions": async (db, args) => {
      const summary = await applyDiscoveredDefinitions(
        db.prisma,
        args[0] as DefinitionWire[],
        args[1] as DefinitionApplyContext
      );
      await projectPluginInventory(db.prisma);
      return summary;
    },
    "packScanner.collectDefinitions": (db) =>
      collectDefinitionContentFromDefaults(db.prisma),
    "plans.backfill": async (db, args) => {
      const plansDir = typeof args[0] === "string" ? args[0] : "";
      const captures = extractPlansFromPlansDir(plansDir);
      await upsertPlans(db.prisma, captures);
      return captures.length;
    },
  };

  return storeOps;
}

import { z } from "zod";
import {
  emptySyncStateCursor,
  LANE_RUN_COLUMN_SCHEMAS,
  type PersistedLaneRun,
} from "../agent-sync/sync-cursor-state-source.js";
import { buildLaneRunSourceKey } from "../agent-sync/sync-lane-run-key.js";
import type { DesktopPrisma } from "./prisma-client.js";
import type { SyncStateContractStamps } from "./sync-cursor-state.js";

export function sqliteRecordLaneRun(
  prisma: DesktopPrisma,
  sourceKey: string,
  run: PersistedLaneRun,
  stamps: SyncStateContractStamps
): Promise<void> {
  return upsertLaneRunColumns(
    prisma,
    sourceKey,
    {
      laneStalledSince: run.laneStalledSince,
      laneGaveUpAt: run.laneGaveUpAt,
      laneGaveUpReason: run.laneGaveUpReason,
      laneGaveUpSource: run.laneGaveUpSource,
    },
    stamps
  );
}

export function sqliteRecordLaneGiveUp(
  prisma: Pick<DesktopPrisma, "write">,
  sourceKey: string,
  gaveUpAt: string | null,
  stamps: SyncStateContractStamps
): Promise<void> {
  return upsertLaneRunColumns(
    prisma,
    sourceKey,
    { laneGaveUpAt: gaveUpAt },
    stamps
  );
}

async function upsertLaneRunColumns(
  prisma: Pick<DesktopPrisma, "write">,
  sourceKey: string,
  columns: Partial<PersistedLaneRun>,
  stamps: SyncStateContractStamps
): Promise<void> {
  assertWritableLaneRunColumns(columns);
  const laneRunKey = buildLaneRunSourceKey(sourceKey);
  const updatedAt = new Date().toISOString();
  await prisma.write((client) =>
    client.syncState.upsert({
      where: { sourceKey: laneRunKey },
      create: {
        sourceKey: laneRunKey,
        ...emptySyncStateCursor(),
        ...columns,
        ...stamps,
        updatedAt,
      },
      update: { ...columns, updatedAt },
      select: { sourceKey: true },
    })
  );
}

export function assertWritableLaneRunColumns(
  columns: Partial<PersistedLaneRun>
): void {
  const parsed = LANE_RUN_WRITE_SCHEMA.safeParse(columns);
  if (!parsed.success) {
    const refused = parsed.error.issues.map((issue) => issue.path.join("."));
    throw new Error(
      `refused a lane-run write outside its column domain: ${refused.join(", ")}`
    );
  }
}

const LANE_RUN_WRITE_SCHEMA = z.object({
  laneStalledSince: LANE_RUN_COLUMN_SCHEMAS.laneStalledSince.nullish(),
  laneGaveUpAt: LANE_RUN_COLUMN_SCHEMAS.laneGaveUpAt.nullish(),
  laneGaveUpReason: LANE_RUN_COLUMN_SCHEMAS.laneGaveUpReason.nullish(),
  laneGaveUpSource: LANE_RUN_COLUMN_SCHEMAS.laneGaveUpSource.nullish(),
} satisfies Record<keyof PersistedLaneRun, z.ZodTypeAny>);

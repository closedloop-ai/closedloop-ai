import { VIBE_SEED_MACHINE_NAME } from "@repo/api/src/vibe-seed-corpus";
import { withDb } from "@repo/database";
import { ensurePerfComputeTarget } from "../../perf-import-desktop-snapshot";
import { openSnapshot } from "../../perf-import-desktop-snapshot-reads";
import type { CorpusShift } from "../core/corpus-shift";
import type { VibeSeedContext } from "../stage";

export type DesktopSyncTarget = {
  readonly organizationId: string;
  readonly userId: string;
  readonly computeTargetId: string;
  readonly clerkUserId: null;
  readonly storePath: string;
  readonly shift: CorpusShift;
  readonly now: Date;
  readonly log: (message: string) => void;
};

export async function resolveDesktopSyncTarget(
  context: VibeSeedContext,
  stageName: string
): Promise<DesktopSyncTarget> {
  if (context.desktopStorePath === null) {
    throw new Error(
      `${stageName} replays the golden Desktop store's sync lanes; the run has no store`
    );
  }
  const computeTargetId = await ensurePerfComputeTarget(
    { organizationId: context.organizationId, userId: context.userId },
    VIBE_SEED_MACHINE_NAME
  );
  return {
    organizationId: context.organizationId,
    userId: context.userId,
    computeTargetId,
    clerkUserId: null,
    storePath: context.desktopStorePath,
    shift: { shiftMs: context.corpusShiftMs, nowMs: context.now.getTime() },
    now: context.now,
    log: context.log,
  };
}

export type OwnedDesktopSyncTarget = DesktopSyncTarget & {
  readonly externalSessionIds: ReadonlySet<string>;
};

export async function resolveDesktopSyncTargets(
  context: VibeSeedContext,
  stageName: string
): Promise<OwnedDesktopSyncTarget[]> {
  const base = await resolveDesktopSyncTarget(context, stageName);
  const targets = await withDb((db) =>
    db.computeTarget.findMany({
      where: {
        organizationId: context.organizationId,
        sessionDetails: { some: {} },
      },
      orderBy: { machineName: "asc" },
      select: {
        id: true,
        userId: true,
        sessionDetails: { select: { externalSessionId: true } },
      },
    })
  );
  const corpusSessionIds = readStoreSessionIds(base.storePath);
  return targets.flatMap((target) => {
    const externalSessionIds = new Set(
      target.sessionDetails
        .map((session) => session.externalSessionId)
        .filter((id) => corpusSessionIds.has(id))
    );
    return externalSessionIds.size === 0
      ? []
      : [
          {
            ...base,
            computeTargetId: target.id,
            userId: target.userId,
            externalSessionIds,
          },
        ];
  });
}

function readStoreSessionIds(storePath: string): ReadonlySet<string> {
  const db = openSnapshot(storePath);
  try {
    return new Set(
      db
        .prepare("SELECT id FROM sessions")
        .all()
        .map((row) => String(row.id))
    );
  } finally {
    db.close();
  }
}

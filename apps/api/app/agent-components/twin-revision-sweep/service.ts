import { Prisma, withDb } from "@repo/database";
import { NormalizedDefinitionKind } from "@repo/lib/harness/types";
import { tryAcquireTwinSweepLock } from "./twin-reference-lock";
import { isTwinReferenced } from "./twin-references";
import {
  type IdentifiedTwin,
  isTwinAt,
  type TwinRevisionRow,
  type TwinRevisionTarget,
  twinTargetsOf,
} from "./twin-revisions";

export const TWIN_SWEEP_PAGE_SIZE = 100;

const TRANSCRIPT_SNAPSHOT_KINDS: readonly string[] = Object.values(
  NormalizedDefinitionKind
);

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export type TwinRevisionSweepOptions = {
  apply: boolean;
  organizationId?: string;
};

export type TwinRevisionSweepResult = {
  scanned: number;
  twins: number;
  deleted: number;
  keptReferenced: number;
  keptBusy: number;
  keptUnverifiable: number;
};

export async function sweepTwinComponentRevisions(
  options: TwinRevisionSweepOptions
): Promise<TwinRevisionSweepResult> {
  const result: TwinRevisionSweepResult = {
    scanned: 0,
    twins: 0,
    deleted: 0,
    keptReferenced: 0,
    keptBusy: 0,
    keptUnverifiable: 0,
  };
  const twinIds = new Set<string>();
  const unverifiedIds = new Set<string>();
  let cursor = NIL_UUID;
  for (;;) {
    const page = await readFamilyRevisionPage(cursor, options.organizationId);
    result.scanned += page.length;
    const targets: TwinRevisionTarget[] = [];
    for (const row of page) {
      const rowTargets = twinTargetsOf(row);
      if (rowTargets.length === 0) {
        unverifiedIds.add(row.id);
      } else {
        targets.push(...rowTargets);
      }
    }
    for (const identified of await findTwins(targets)) {
      if (twinIds.has(identified.twin.id)) {
        continue;
      }
      twinIds.add(identified.twin.id);
      result.twins += 1;
      result[await settleTwin(identified, options.apply)] += 1;
    }
    const last = page.at(-1);
    if (!last || page.length < TWIN_SWEEP_PAGE_SIZE) {
      break;
    }
    cursor = last.id;
  }
  result.keptUnverifiable = [...unverifiedIds].filter(
    (id) => !twinIds.has(id)
  ).length;
  return result;
}

function readFamilyRevisionPage(
  cursor: string,
  organizationId: string | undefined
): Promise<TwinRevisionRow[]> {
  const organizationFilter = organizationId
    ? Prisma.sql`AND v.organization_id = ${organizationId}::uuid`
    : Prisma.empty;
  return withDb((db) =>
    db.$queryRaw<TwinRevisionRow[]>(Prisma.sql`
      SELECT v.id, v.organization_id AS "organizationId",
             v.component_kind AS "componentKind",
             v.component_key AS "componentKey", v.source,
             v.content_hash AS "contentHash", v.content
        FROM agent_component_versions v
       WHERE v.component_kind = ANY(${TRANSCRIPT_SNAPSHOT_KINDS}::text[])
         AND v.id > ${cursor}::uuid
         ${organizationFilter}
         AND EXISTS (
               SELECT 1 FROM agent_component_versions s
                WHERE s.organization_id = v.organization_id
                  AND s.component_kind = v.component_kind
                  AND s.component_key = v.component_key
                  AND s.source = v.source
                  AND s.id <> v.id)
       ORDER BY v.id
       LIMIT ${TWIN_SWEEP_PAGE_SIZE}
    `)
  );
}

async function findTwins(
  targets: readonly TwinRevisionTarget[]
): Promise<IdentifiedTwin[]> {
  if (targets.length === 0) {
    return [];
  }
  const candidates = await withDb((db) =>
    db.agentComponentVersion.findMany({
      where: { OR: targets.map(familyKeyWhere) },
      select: {
        id: true,
        organizationId: true,
        componentKind: true,
        componentKey: true,
        source: true,
        contentHash: true,
        content: true,
        usageScopeHash: true,
        definitionVersionId: true,
        definitionVersion: { select: { definitionHash: true } },
      },
    })
  );
  const twins = candidates.filter((candidate) =>
    targets.some((target) => isTwinAt(candidate, target))
  );
  if (twins.length === 0) {
    return [];
  }
  const familyTargets = (
    await withDb((db) =>
      db.agentComponentVersion.findMany({
        where: {
          OR: twins.map((twin) => ({
            organizationId: twin.organizationId,
            componentKind: twin.componentKind,
            componentKey: twin.componentKey,
            source: twin.source,
          })),
        },
        select: {
          id: true,
          organizationId: true,
          componentKind: true,
          componentKey: true,
          source: true,
          contentHash: true,
          content: true,
        },
      })
    )
  ).flatMap(twinTargetsOf);
  return twins.map((twin) => ({
    twin,
    sharedHashes: new Set(
      familyTargets
        .filter((target) => isTwinAt(twin, target))
        .map((target) => target.revisionUsageHash)
    ),
  }));
}

function familyKeyWhere(target: TwinRevisionTarget) {
  return {
    organizationId: target.organizationId,
    componentKind: target.componentKind,
    componentKey: target.componentKey,
    source: target.source,
    contentHash: target.contentHash,
  };
}

type TwinOutcome = "deleted" | "keptReferenced" | "keptBusy";

async function settleTwin(
  identified: IdentifiedTwin,
  apply: boolean
): Promise<TwinOutcome> {
  const { twin } = identified;
  if (!apply) {
    return (await withDb((db) => isTwinReferenced(db, identified)))
      ? "keptReferenced"
      : "deleted";
  }
  return await withDb.tx(async (tx) => {
    if (!(await tryAcquireTwinSweepLock(tx, twin.organizationId))) {
      return "keptBusy";
    }
    if (await isTwinReferenced(tx, identified)) {
      return "keptReferenced";
    }
    const { count } = await tx.agentComponentVersion.deleteMany({
      where: { id: twin.id, contentHash: twin.contentHash },
    });
    return count > 0 ? "deleted" : "keptReferenced";
  });
}

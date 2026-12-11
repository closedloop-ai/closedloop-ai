import type { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { inferComponentFormat } from "@repo/api/src/types/agent-component-properties";
import { Result, Status } from "@repo/api/src/types/result";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import {
  SourceAccessState,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { log } from "@repo/observability/log";
import { acquireTwinReferenceWriterLock } from "@/app/agent-components/twin-revision-sweep/twin-reference-lock";
import type { TwinRevisionRow } from "@/app/agent-components/twin-revision-sweep/twin-revisions";
import { agentComponentInvocationsService } from "@/app/agent-sessions/service/component-invocations";
import { computeTargetsService } from "@/app/compute-targets/service";
import { registerDefinitionVersion } from "@/app/definition-registry/service";
import {
  agentComponentProjection,
  type SearchProjectionInput,
  searchIndexService,
} from "@/app/search/search-index-service";
import { admitSyncedCommandComponents } from "@/lib/command-key-admission";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import type { DesktopAgentComponentsPayload } from "@/lib/desktop-agent-sessions-schema";
import { projectIndexKey } from "@/lib/index-key-projection";
import {
  type RecordWriteInTransaction,
  writeInShape,
} from "@/lib/record-write-in-transaction";
import { withoutBodyTwinVariants } from "./body-twin-variants";
import {
  resolveStoredComponentIdentity,
  type StoredComponentIdentity,
  type SyncedComponent,
  toComponentIndexKeys,
} from "./component-identity-lookup";
import { reportComponentIndexKeyProjections } from "./component-index-key-telemetry";
import {
  mapSyncedComponentToUpsert,
  parseDateField,
} from "./component-upsert-args";
import type { DesktopComponentsSyncResponse } from "./contract";
import { dropSkillShadowedCommands } from "./skill-shadow-guard";
import { degradeUnstorableComponentTimestamps } from "./timestamp-floor";
import { reportDegradedComponentTimestamps } from "./timestamp-floor-telemetry";
import { linkVariantDefinitionVersions } from "./variant-definition-version-link";
import { persistVariantUsageScopeHashes } from "./variant-usage-scope-hash";
import {
  buildVariantVersionRows,
  type VariantVersionRow,
} from "./variant-version-rows";
import {
  resolveStoredVersionContentHashes,
  type VersionContentHashResolver,
} from "./version-content-hash-lookup";

type DesktopComponentsSyncInput = {
  clerkUserId: string | null;
  computeTargetId: string;
  organizationId: string;
  payload: DesktopAgentComponentsPayload;
  userId: string;
};

function buildVersionUpsert(
  component: SyncedComponent,
  organizationId: string,
  stored: StoredComponentIdentity,
  contentHashFor: VersionContentHashResolver
) {
  if (component.content == null || component.contentHash == null) {
    return null;
  }

  const componentKey = stored.componentKey ?? stored.externalComponentId;
  // ISS-10183: the key an existing version row is STORED under, so a legacy row
  // under a raw over-budget hash is upserted onto rather than duplicated.
  const contentHash = contentHashFor(component.contentHash).value;
  return {
    where: {
      organizationId_componentKind_componentKey_source_contentHash: {
        organizationId,
        componentKind: stored.componentKind,
        componentKey,
        source: "",
        contentHash,
      },
    },
    create: {
      organizationId,
      componentKind: stored.componentKind,
      componentKey,
      source: "",
      contentHash,
      content: component.content,
      usageScopeHash: component.usageScopeHash ?? null,
      format: inferComponentFormat(
        component.componentKind,
        component.installPath
      ),

      firstSeenAt:
        parseDateField(component.contentFirstSeenAt) ??
        parseDateField(component.lastSeenAt),
      lastSeenAt: parseDateField(component.lastSeenAt),
    },

    update: component.usageScopeHash
      ? { usageScopeHash: component.usageScopeHash, content: component.content }
      : {},

    select: { id: true },
  };
}

type VersionObservation = {
  organizationId: string;
  componentKind: string;
  componentKey: string;
  source: string;
  contentHash: string;
  firstSeenAt: Date | null;
  lastSeenAt: Date | null;
};

async function persistVariantVersionRows(
  db: TransactionClient,
  rows: readonly VariantVersionRow[]
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await db.agentComponentVersion.createMany({
    data: rows.map(
      ({
        fingerprintKind: _fingerprint,
        definitionKind: _definition,
        ...row
      }) => row
    ),
    skipDuplicates: true,
  });
  await widenVersionObservationWindows(db, rows);
  await persistVariantUsageScopeHashes(db, rows);
  await linkVariantDefinitionVersions(db, rows);
}

function versionIdentityWhereSource(versionUpsert: {
  create: {
    organizationId: string;
    componentKind: string;
    componentKey: string;
    source: string;
    contentHash: string;
  };
}) {
  return {
    organizationId: versionUpsert.create.organizationId,
    componentKind: versionUpsert.create.componentKind,
    componentKey: versionUpsert.create.componentKey,
    source: versionUpsert.create.source,
    contentHash: versionUpsert.create.contentHash,
  };
}

function versionIdentityWhere(row: VersionObservation) {
  return {
    organizationId: row.organizationId,
    componentKind: row.componentKind,
    componentKey: row.componentKey,
    source: row.source,
    contentHash: row.contentHash,
  };
}

async function widenVersionObservationWindows(
  db: TransactionClient,
  rows: readonly VersionObservation[]
): Promise<void> {
  const byFirstSeen = new Map<number, VersionObservation[]>();
  const byLastSeen = new Map<number, VersionObservation[]>();
  for (const row of rows) {
    if (row.firstSeenAt) {
      appendGrouped(byFirstSeen, row.firstSeenAt.getTime(), row);
    }
    if (row.lastSeenAt) {
      appendGrouped(byLastSeen, row.lastSeenAt.getTime(), row);
    }
  }
  for (const [time, group] of byFirstSeen) {
    const observedAt = new Date(time);
    await db.agentComponentVersion.updateMany({
      where: {
        OR: group.map(versionIdentityWhere),
        firstSeenAt: { gt: observedAt },
      },
      data: { firstSeenAt: observedAt },
    });
  }
  for (const [time, group] of byLastSeen) {
    const observedAt = new Date(time);
    await db.agentComponentVersion.updateMany({
      where: {
        OR: group.map(versionIdentityWhere),
        lastSeenAt: { lt: observedAt },
      },
      data: { lastSeenAt: observedAt },
    });
  }
}

function appendGrouped<K, V>(groups: Map<K, V[]>, key: K, row: V): void {
  const existing = groups.get(key);
  if (existing) {
    existing.push(row);
    return;
  }
  groups.set(key, [row]);
}

async function registerDefinitionVersionForComponent(
  db: TransactionClient,
  component: SyncedComponent,
  stored: StoredComponentIdentity,
  organizationId: string,
  computeTargetId: string,
  contentHash: string
): Promise<void> {
  if (component.content == null || component.contentHash == null) {
    return;
  }
  const definitionVersionId = await registerDefinitionVersion(db, {
    organizationId,

    componentKind: component.componentKind as AgentComponentKind,
    storedComponentKind: projectIndexKey(component.componentKind)
      .value as AgentComponentKind,
    content: component.content,
    format: inferComponentFormat(
      component.componentKind,
      component.installPath
    ),
    computeTargetId,
    installPath: component.installPath ?? null,
    accessState:
      component.accessState === "inaccessible"
        ? SourceAccessState.inaccessible
        : SourceAccessState.accessible,
    observedAt:
      parseDateField(component.scannedAt) ??
      parseDateField(component.lastSeenAt) ??
      undefined,
  });

  const componentKey = stored.componentKey ?? stored.externalComponentId;
  await db.agentComponentVersion.update({
    where: {
      organizationId_componentKind_componentKey_source_contentHash: {
        organizationId,
        componentKind: stored.componentKind,
        componentKey,
        source: "",
        // ISS-10183: the key `buildVersionUpsert` wrote with, so a legacy raw
        // hash is stamped on the row the upsert adopted.
        contentHash,
      },
    },
    data: { definitionVersionId },
    select: { id: true },
  });
}

export const desktopComponentsSyncService = {
  async sync(
    input: DesktopComponentsSyncInput,
    recordInventoryWrite?: RecordWriteInTransaction<undefined>
  ): Promise<Result<DesktopComponentsSyncResponse, typeof Status.Forbidden>> {
    const target = await computeTargetsService.findOwnedDeviceById(
      input.computeTargetId,
      input.organizationId,
      input.userId
    );
    if (!target) {
      return Result.err(Status.Forbidden);
    }

    const { components, schemaVersion: _schemaVersion } = input.payload;

    const indexed: ReturnType<typeof agentComponentProjection>[] = [];
    const removed: string[] = [];

    let indexKeyProjections = 0;

    try {
      await withDb(async (db) => {
        const admitted = admitSyncedCommandComponents(components);
        if (admitted.length !== components.length) {
          log.info("Dropped inadmissible command components at sync ingest", {
            computeTargetId: input.computeTargetId,
            droppedCount: components.length - admitted.length,
            organizationId: input.organizationId,
          });
        }
        const unshadowed = await dropSkillShadowedCommands(
          db,
          admitted,
          input.computeTargetId
        );
        if (unshadowed.length !== admitted.length) {
          log.info("Dropped skill-shadowed phantom command components", {
            computeTargetId: input.computeTargetId,
            droppedCount: admitted.length - unshadowed.length,
            organizationId: input.organizationId,
          });
        }

        const { components: ingestible, degraded } =
          degradeUnstorableComponentTimestamps(unshadowed);
        reportDegradedComponentTimestamps(
          {
            computeTargetId: input.computeTargetId,
            organizationId: input.organizationId,
          },
          degraded
        );

        const variantRows: VariantVersionRow[] = [];
        const primaryRows: Omit<TwinRevisionRow, "id">[] = [];

        let variantIndexKeyProjections = 0;
        await mapWithDbConcurrency(ingestible, async (component) => {
          const variants = await writeInShape(recordInventoryWrite, {
            unrecorded: async () => {
              const { upserted, ...identity } = await withDb.tx(async (tx) => {
                await acquireTwinReferenceWriterLock(tx, input.organizationId);
                return await upsertSyncedComponent(tx, component, input);
              });

              indexKeyProjections +=
                toComponentIndexKeys(component).projectedCount;
              collectComponentProjection({ indexed, removed }, upserted);
              return await writeComponentHistory(
                db,
                component,
                input,
                identity
              );
            },

            recorded: async (record) => {
              const written = await withDb.tx(async (tx) => {
                await acquireTwinReferenceWriterLock(tx, input.organizationId);
                const { upserted, ...identity } = await upsertSyncedComponent(
                  tx,
                  component,
                  input
                );
                const history = await writeComponentHistory(
                  tx,
                  component,
                  input,
                  identity
                );
                await record(tx, undefined);
                return { upserted, history };
              });
              indexKeyProjections +=
                toComponentIndexKeys(component).projectedCount;
              collectComponentProjection(
                { indexed, removed },
                written.upserted
              );
              return written.history;
            },
          });
          variantIndexKeyProjections += variants.projectedCount;
          variantRows.push(...variants.rows);
          if (variants.primary) {
            primaryRows.push(variants.primary);
          }
        });
        if (variantRows.length > 0) {
          const retainedRows = await withoutBodyTwinVariants(
            db,
            variantRows,
            primaryRows
          );
          await writeInShape(recordInventoryWrite, {
            unrecorded: () => persistVariantVersionRows(db, retainedRows),
            recorded: (record) =>
              persistRecordedVariantRows(retainedRows, record),
          });
        }
        indexKeyProjections += variantIndexKeyProjections;
      });
    } finally {
      flushComponentSearchIndex(input.organizationId, indexed, removed);

      reportComponentIndexKeyProjections(input, indexKeyProjections);
    }

    try {
      await agentComponentInvocationsService.relinkActiveForComputeTarget({
        organizationId: input.organizationId,
        computeTargetId: input.computeTargetId,
      });
    } catch (error) {
      log.warn("Late agent component invocation relink failed", {
        organizationId: input.organizationId,
        computeTargetId: input.computeTargetId,
        error,
      });
    }

    return Result.ok({ synced: true });
  },
};

function flushComponentSearchIndex(
  organizationId: string,
  indexed: SearchProjectionInput[],
  removed: string[]
): void {
  searchIndexService.indexManyAfterCommit(dedupeProjectionsBySlug(indexed));
  searchIndexService.removeManyAfterCommit(
    removed.map((componentId) => ({
      organizationId,
      entityType: SearchEntityType.AgentComponent,
      entityId: componentId,
    }))
  );
}

function dedupeProjectionsBySlug(
  projections: SearchProjectionInput[]
): SearchProjectionInput[] {
  const bySlug = new Map<string, SearchProjectionInput>();
  const keyless: SearchProjectionInput[] = [];
  for (const projection of projections) {
    if (projection.slug === null) {
      keyless.push(projection);
      continue;
    }
    const existing = bySlug.get(projection.slug);
    if (!existing || projection.updatedAt > existing.updatedAt) {
      bySlug.set(projection.slug, projection);
    }
  }
  return [...bySlug.values(), ...keyless];
}

async function upsertSyncedComponent(
  db: TransactionClient,
  component: SyncedComponent,
  input: DesktopComponentsSyncInput
) {
  const stored = await resolveStoredComponentIdentity(
    db,
    input.computeTargetId,
    component
  );
  // ISS-10183: resolved before the inventory write so the row's `contentHash`
  // and its version row agree on the stored spelling.
  const contentHashFor = await resolveStoredVersionContentHashes(
    db,
    {
      organizationId: input.organizationId,
      componentKind: stored.componentKind,
      componentKey: stored.componentKey ?? stored.externalComponentId,
    },
    versionWireHashes(component)
  );
  const upserted = await db.agentComponent.upsert(
    mapSyncedComponentToUpsert(
      component,
      input.organizationId,
      input.computeTargetId,
      stored,
      component.contentHash == null
        ? null
        : contentHashFor(component.contentHash).value
    )
  );
  return { stored, upserted, contentHashFor };
}

async function writeComponentHistory(
  db: TransactionClient,
  component: SyncedComponent,
  input: DesktopComponentsSyncInput,
  { stored, contentHashFor }: ResolvedComponentIdentity
) {
  const versionUpsert = buildVersionUpsert(
    component,
    input.organizationId,
    stored,
    contentHashFor
  );
  if (versionUpsert) {
    await db.agentComponentVersion.upsert(versionUpsert);

    await widenVersionObservationWindows(db, [
      {
        ...versionIdentityWhereSource(versionUpsert),
        firstSeenAt: versionUpsert.create.firstSeenAt ?? null,
        lastSeenAt: versionUpsert.create.lastSeenAt ?? null,
      },
    ]);

    await registerDefinitionVersionForComponent(
      db,
      component,
      stored,
      input.organizationId,
      input.computeTargetId,
      versionUpsert.create.contentHash
    );
  }

  return {
    ...buildVariantVersionRows(
      component,
      input.organizationId,
      stored,
      contentHashFor
    ),
    primary: versionUpsert?.create,
  };
}

function collectComponentProjection(
  projections: {
    indexed: ReturnType<typeof agentComponentProjection>[];
    removed: string[];
  },
  upserted: Awaited<ReturnType<typeof upsertSyncedComponent>>["upserted"]
): void {
  if (upserted.uninstalledAt === null) {
    projections.indexed.push(
      agentComponentProjection({
        id: upserted.id,
        organizationId: upserted.organizationId,
        componentKind: upserted.componentKind,
        name: upserted.name,
        componentKey: upserted.componentKey,
        externalComponentId: upserted.externalComponentId,
        description: upserted.description,
        updatedAt: upserted.updatedAt,

        contentHash: upserted.contentHash,
      })
    );
  } else {
    projections.removed.push(upserted.id);
  }
}

async function persistRecordedVariantRows(
  rows: readonly VariantVersionRow[],
  record: RecordWriteInTransaction<undefined>
): Promise<void> {
  await withDb.tx(async (tx) => {
    await persistVariantVersionRows(tx, rows);
    await record(tx, undefined);
  });
}

/**
 * ISS-10183: every hash this component writes under — the primary's and each
 * retained variant's — so one read resolves them all. The primary is probed even
 * without content (whitlockk review): the inventory row still takes its hash, and
 * projecting it would split that row from a version row adopted under the raw
 * spelling.
 */
function versionWireHashes(component: SyncedComponent): string[] {
  const hashes = (component.variants ?? []).map(
    (variant) => variant.contentHash
  );
  if (component.contentHash != null) {
    hashes.push(component.contentHash);
  }
  return hashes;
}

/** ISS-10183: the identity one component's writes share, resolved once. */
type ResolvedComponentIdentity = {
  stored: StoredComponentIdentity;
  contentHashFor: VersionContentHashResolver;
};

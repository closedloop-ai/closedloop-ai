import "server-only";

import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import type {
  AgentComponentKind,
  ComponentVersion,
  SourceAccessState as SourceAccessStateDto,
  SourceOccurrence as SourceOccurrenceDto,
  SourceOccurrenceType as SourceOccurrenceTypeDto,
} from "@repo/api/src/types/agent-component";
import { buildComponentVersions } from "@repo/api/src/types/agent-component";
import type { ComponentSourceProvenance } from "@repo/api/src/types/component-source";
import type { TransactionClient, withDb } from "@repo/database";
import { SourceAccessState, SourceOccurrenceType } from "@repo/database";
import { escapeSqlLikeLiteral } from "@/lib/sql-like";
import { AUTHORED_REVISION_SOURCE } from "../agent-components/authored-revision-source";

type DbClient = Parameters<Parameters<typeof withDb>[0]>[0];

export type RegisterDefinitionInput = {
  organizationId: string;
  componentKind: AgentComponentKind;
  storedComponentKind?: AgentComponentKind;
  content: string;
  format?: string | null;
  editorUserId?: string | null;
  occurrenceType?: SourceOccurrenceType;
  accessState?: SourceAccessState;
  computeTargetId?: string | null;
  installPath?: string | null;
  packId?: string | null;
  observedAt?: Date;
};

function definitionFingerprintOf(content: string, kind: AgentComponentKind) {
  return computeDefinitionHash({ frontmatter: "", body: content, kind });
}

export async function registerDefinitionVersion(
  tx: TransactionClient,
  input: RegisterDefinitionInput
): Promise<string> {
  const definitionVersionId = await ensureDefinitionVersion(tx, input);
  await recordDefinitionSourceOccurrence(tx, {
    organizationId: input.organizationId,
    definitionVersionId,
    occurrenceType: input.occurrenceType ?? SourceOccurrenceType.local,
    accessState: input.accessState ?? SourceAccessState.accessible,
    computeTargetId: input.computeTargetId ?? null,
    installPath: input.installPath ?? null,
    packId: input.packId ?? "",
    observedAt: input.observedAt,
  });
  return definitionVersionId;
}

async function upsertSourceOccurrence(
  tx: TransactionClient,
  args: {
    organizationId: string;
    definitionVersionId: string;
    occurrenceType: SourceOccurrenceType;
    accessState: SourceAccessState;
    computeTargetId: string | null;
    localPath: string;
    repoFullName?: string;
    repoPath?: string;
    repoCommit?: string;
    packId: string;
    now: Date;
  }
): Promise<string> {
  const {
    organizationId,
    definitionVersionId,
    occurrenceType,
    accessState,
    computeTargetId,
    localPath,
    packId,
    now,
  } = args;
  const repoFullName = args.repoFullName ?? "";
  const repoPath = args.repoPath ?? "";
  const repoCommit = args.repoCommit ?? "";

  if (computeTargetId != null) {
    const occurrence = await tx.sourceOccurrence.upsert({
      where: {
        definitionVersionId_occurrenceType_repoFullName_repoPath_repoCommit_computeTargetId_localPath_packId:
          {
            definitionVersionId,
            occurrenceType,
            repoFullName,
            repoPath,
            repoCommit,
            computeTargetId,
            localPath,
            packId,
          },
      },
      create: {
        organizationId,
        definitionVersionId,
        occurrenceType,
        accessState,
        repoFullName,
        repoPath,
        repoCommit,
        computeTargetId,
        localPath,
        packId,
        firstSeenAt: now,
        lastSeenAt: now,
      },
      update: {},
      select: { id: true },
    });
    await updateSourceOccurrenceObservation(
      tx,
      occurrence.id,
      accessState,
      now
    );
    return occurrence.id;
  }

  await tx.$executeRaw`
    INSERT INTO "source_occurrences" (
      "id", "organization_id", "definition_version_id", "occurrence_type",
      "access_state", "repo_full_name", "repo_path", "repo_commit",
      "compute_target_id", "local_path", "pack_id",
      "first_seen_at", "last_seen_at", "created_at", "updated_at"
    )
    VALUES (
      gen_random_uuid(), ${organizationId}::uuid, ${definitionVersionId}::uuid,
      ${occurrenceType}::"source_occurrence_type", ${accessState}::"source_access_state",
      ${repoFullName}, ${repoPath}, ${repoCommit},
      NULL, ${localPath}, ${packId},
      ${now}, ${now}, ${now}, ${now}
    )
    ON CONFLICT ("definition_version_id", "occurrence_type", "repo_full_name",
      "repo_path", "repo_commit", "local_path", "pack_id")
      WHERE "compute_target_id" IS NULL
    DO UPDATE SET
      "last_seen_at" = ${now},
      "access_state" = ${accessState}::"source_access_state",
      "updated_at" = ${now}
  `;
  const occurrence = await tx.sourceOccurrence.findFirst({
    where: {
      organizationId,
      definitionVersionId,
      occurrenceType,
      repoFullName,
      repoPath,
      repoCommit,
      computeTargetId: null,
      localPath,
      packId,
    },
    select: { id: true },
  });
  if (!occurrence) {
    throw new Error("Null-target source occurrence was not persisted");
  }
  return occurrence.id;
}

type ComponentVersionJoinRow = {
  contentHash: string;
  source: string | null;
  format: string | null;
  firstSeenAt: Date | null;
  definitionVersion: {
    definitionHash: string;
    normalizerContractVersion: number;
  } | null;
  forkedFrom: { contentHash: string } | null;
  content: string;
};

export async function getVersionsForComponent(
  db: DbClient,
  organizationId: string,
  componentKind: string,
  componentKeys: readonly string[],
  currentHash: string | null,
  take: number,
  provenance: ComponentSourceProvenance
): Promise<ComponentVersionHistory> {
  const where = componentVersionKeyWhere(
    organizationId,
    componentKind,
    componentKeys
  );
  const orderBy = [
    { lastSeenAt: "desc" as const },
    { firstSeenAt: "desc" as const },
  ];
  const rows = (await db.agentComponentVersion.findMany({
    where,
    orderBy,
    select: {
      contentHash: true,
      source: true,
      format: true,
      firstSeenAt: true,
      content: true,
      definitionVersion: {
        select: {
          definitionHash: true,
          normalizerContractVersion: true,
        },
      },
      forkedFrom: { select: { contentHash: true } },
    },
    take,
  })) as ComponentVersionJoinRow[];

  const sentinel = await db.agentComponentVersion.findMany({
    where,
    orderBy,
    select: { contentHash: true },
    skip: take,
    take: 1,
  });
  const truncated = sentinel.length > 0;
  const versions = buildComponentVersions(
    rows.map((v) => ({
      contentHash: v.contentHash,
      definitionHash: v.definitionVersion?.definitionHash,
      normalizerContractVersion: v.definitionVersion?.normalizerContractVersion,
      source: v.source === AUTHORED_REVISION_SOURCE ? null : v.source,
      authored: v.source === AUTHORED_REVISION_SOURCE,
      forkedFromHash: v.forkedFrom?.contentHash,
      format: v.format,
      createdAt: v.firstSeenAt?.toISOString() ?? "",
      content: v.content,
    })),
    currentHash,
    provenance
  );
  return { versions, truncated };
}

export type ComponentVersionHistory = {
  versions: ComponentVersion[];
  truncated: boolean;
};

function toSourceOccurrenceDto(row: {
  occurrenceType: SourceOccurrenceType;
  accessState: SourceAccessState;
  repoFullName: string | null;
  repoPath: string | null;
  repoCommit: string | null;
  computeTargetId: string | null;
  localPath: string | null;
  packId: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
}): SourceOccurrenceDto {
  return {
    occurrenceType: row.occurrenceType as SourceOccurrenceTypeDto,
    accessState: row.accessState as SourceAccessStateDto,
    repoFullName: row.repoFullName || null,
    repoPath: row.repoPath || null,
    repoCommit: row.repoCommit || null,
    computeTargetId: row.computeTargetId ?? null,
    localPath: row.localPath || null,
    packId: row.packId || null,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
  };
}

export async function getSourceOccurrences(
  db: DbClient,
  organizationId: string,
  definitionVersionId: string,
  take = 200
): Promise<SourceOccurrenceDto[]> {
  const rows = await db.sourceOccurrence.findMany({
    where: { organizationId, definitionVersionId },
    orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
    select: {
      occurrenceType: true,
      accessState: true,
      repoFullName: true,
      repoPath: true,
      repoCommit: true,
      computeTargetId: true,
      localPath: true,
      packId: true,
      firstSeenAt: true,
      lastSeenAt: true,
    },
    take,
  });
  return rows.map(toSourceOccurrenceDto);
}

export async function ensureDefinitionVersion(
  tx: TransactionClient,
  input: EnsureDefinitionVersionInput
): Promise<string> {
  const { definitionHash, normalizerContractVersion } = definitionFingerprintOf(
    input.content,
    input.componentKind
  );
  const now = input.observedAt ?? new Date();
  const version = await tx.definitionVersion.upsert({
    where: {
      organizationId_definitionHash: {
        organizationId: input.organizationId,
        definitionHash,
      },
    },
    create: {
      organizationId: input.organizationId,
      componentKind: input.storedComponentKind ?? input.componentKind,
      definitionHash,
      normalizerContractVersion,
      content: input.content,
      format: input.format ?? null,
      firstSeenAt: now,
      lastSeenAt: now,
    },
    update: {},
    select: { id: true },
  });
  await updateDefinitionObservationWindow(tx, version.id, now);
  await recordDefinitionVersionEditor(tx, version.id, input.editorUserId, now);
  return version.id;
}

async function recordDefinitionVersionEditor(
  tx: TransactionClient,
  definitionVersionId: string,
  editorUserId: string | null | undefined,
  observedAt: Date
): Promise<void> {
  if (!editorUserId) {
    return;
  }
  await tx.$executeRaw`
    INSERT INTO "definition_version_editors" (
      "id", "definition_version_id", "user_id",
      "first_edited_at", "last_edited_at", "created_at", "updated_at"
    )
    VALUES (
      gen_random_uuid(), ${definitionVersionId}::uuid, ${editorUserId}::uuid,
      ${observedAt}, ${observedAt}, ${observedAt}, ${observedAt}
    )
    ON CONFLICT ("definition_version_id", "user_id")
    DO UPDATE SET
      "first_edited_at" = LEAST("definition_version_editors"."first_edited_at", ${observedAt}),
      "last_edited_at" = GREATEST("definition_version_editors"."last_edited_at", ${observedAt}),
      "updated_at" = ${observedAt}
  `;
}

export function recordDefinitionSourceOccurrence(
  tx: TransactionClient,
  input: RecordDefinitionSourceOccurrenceInput
): Promise<string> {
  return upsertSourceOccurrence(tx, {
    organizationId: input.organizationId,
    definitionVersionId: input.definitionVersionId,
    occurrenceType: input.occurrenceType ?? SourceOccurrenceType.local,
    accessState: input.accessState ?? SourceAccessState.accessible,
    computeTargetId: input.computeTargetId ?? null,
    localPath: input.installPath ?? "",
    repoFullName: input.repoFullName,
    repoPath: input.repoPath,
    repoCommit: input.repoCommit,
    packId: input.packId ?? "",
    now: input.observedAt ?? new Date(),
  });
}

export type EnsureDefinitionVersionInput = Pick<
  RegisterDefinitionInput,
  | "organizationId"
  | "componentKind"
  | "storedComponentKind"
  | "content"
  | "format"
  | "observedAt"
  | "editorUserId"
>;

export type RecordDefinitionSourceOccurrenceInput = Pick<
  RegisterDefinitionInput,
  | "organizationId"
  | "occurrenceType"
  | "accessState"
  | "computeTargetId"
  | "installPath"
  | "observedAt"
> & {
  definitionVersionId: string;
  repoFullName?: string;
  repoPath?: string;
  repoCommit?: string;
  packId?: string;
};

async function updateDefinitionObservationWindow(
  tx: TransactionClient,
  definitionVersionId: string,
  observedAt: Date
): Promise<void> {
  await tx.definitionVersion.updateMany({
    where: { id: definitionVersionId, firstSeenAt: { gt: observedAt } },
    data: { firstSeenAt: observedAt },
  });
  await tx.definitionVersion.updateMany({
    where: { id: definitionVersionId, lastSeenAt: { lt: observedAt } },
    data: { lastSeenAt: observedAt },
  });
}

async function updateSourceOccurrenceObservation(
  tx: TransactionClient,
  sourceOccurrenceId: string,
  accessState: SourceAccessState,
  observedAt: Date
): Promise<void> {
  await tx.sourceOccurrence.updateMany({
    where: { id: sourceOccurrenceId, firstSeenAt: { gt: observedAt } },
    data: { firstSeenAt: observedAt },
  });
  await tx.sourceOccurrence.updateMany({
    where: { id: sourceOccurrenceId, lastSeenAt: { lte: observedAt } },
    data: { lastSeenAt: observedAt, accessState },
  });
}

export async function getSourceOccurrencesPage(
  db: DbClient,
  organizationId: string,
  definitionVersionId: string,
  offset: number,
  limit: number
): Promise<{ items: SourceOccurrenceDto[]; total: number }> {
  const where = { organizationId, definitionVersionId };
  const [total, rows] = await Promise.all([
    db.sourceOccurrence.count({ where }),
    db.sourceOccurrence.findMany({
      where,
      orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
      select: {
        occurrenceType: true,
        accessState: true,
        repoFullName: true,
        repoPath: true,
        repoCommit: true,
        computeTargetId: true,
        localPath: true,
        packId: true,
        firstSeenAt: true,
        lastSeenAt: true,
      },
      skip: offset,
      take: limit,
    }),
  ]);
  return { items: rows.map(toSourceOccurrenceDto), total };
}

export function componentVersionKeyWhere(
  organizationId: string,
  componentKind: string,
  componentKeys: readonly string[]
) {
  return {
    organizationId,
    componentKind,
    OR: componentKeys.map((componentKey) => ({
      componentKey: {
        equals: escapeSqlLikeLiteral(componentKey),
        mode: "insensitive" as const,
      },
    })),
  };
}

export async function ensureDefinitionVersions(
  tx: TransactionClient,
  inputs: readonly Omit<EnsureDefinitionVersionInput, "editorUserId">[]
): Promise<string[]> {
  if (inputs.length === 0) {
    return [];
  }
  const now = new Date();
  const prepared = inputs.map((input) => ({
    input,
    observedAt: input.observedAt ?? now,
    ...definitionFingerprintOf(input.content, input.componentKind),
  }));
  await tx.definitionVersion.createMany({
    data: prepared.map((entry) => ({
      organizationId: entry.input.organizationId,
      componentKind:
        entry.input.storedComponentKind ?? entry.input.componentKind,
      definitionHash: entry.definitionHash,
      normalizerContractVersion: entry.normalizerContractVersion,
      content: entry.input.content,
      format: entry.input.format ?? null,
      firstSeenAt: entry.observedAt,
      lastSeenAt: entry.observedAt,
    })),
    skipDuplicates: true,
  });
  const hashesByOrg = new Map<string, Set<string>>();
  for (const entry of prepared) {
    const hashes = hashesByOrg.get(entry.input.organizationId) ?? new Set();
    hashes.add(entry.definitionHash);
    hashesByOrg.set(entry.input.organizationId, hashes);
  }
  const versions = await tx.definitionVersion.findMany({
    where: {
      OR: [...hashesByOrg].map(([organizationId, hashes]) => ({
        organizationId,
        definitionHash: { in: [...hashes] },
      })),
    },
    select: { id: true, organizationId: true, definitionHash: true },
  });
  const idByKey = new Map(
    versions.map((v) => [`${v.organizationId}\0${v.definitionHash}`, v.id])
  );
  const observations = prepared.map((entry) => {
    const id = idByKey.get(
      `${entry.input.organizationId}\0${entry.definitionHash}`
    );
    if (!id) {
      throw new Error("ensureDefinitionVersions: inserted version not found");
    }
    return { id, observedAt: entry.observedAt };
  });
  await widenDefinitionObservationWindows(tx, observations);
  return observations.map((observation) => observation.id);
}

async function widenDefinitionObservationWindows(
  tx: TransactionClient,
  observations: readonly { id: string; observedAt: Date }[]
): Promise<void> {
  const idsByTime = new Map<number, Set<string>>();
  for (const { id, observedAt } of observations) {
    const ids = idsByTime.get(observedAt.getTime()) ?? new Set<string>();
    ids.add(id);
    idsByTime.set(observedAt.getTime(), ids);
  }
  for (const [time, ids] of idsByTime) {
    const observedAt = new Date(time);
    await tx.definitionVersion.updateMany({
      where: { id: { in: [...ids] }, firstSeenAt: { gt: observedAt } },
      data: { firstSeenAt: observedAt },
    });
    await tx.definitionVersion.updateMany({
      where: { id: { in: [...ids] }, lastSeenAt: { lt: observedAt } },
      data: { lastSeenAt: observedAt },
    });
  }
}

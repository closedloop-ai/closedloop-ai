import { normalizeArtifactSubtype } from "@repo/api/src/types/artifact";
import type { CustomFieldReferenceTarget } from "@repo/api/src/types/custom-field";
import {
  CustomFieldType,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import type { TransactionClient } from "@repo/database/generated/internal/prismaNamespace";
import { getPrismaErrorCode } from "@/lib/db-utils";

export class InvalidReferenceTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidReferenceTargetError";
  }
}

export const REFERENCE_FIELD_TYPES: readonly CustomFieldType[] = [
  CustomFieldType.Reference,
  CustomFieldType.ReferenceMulti,
] as const;

export const MAX_REFERENCE_TARGETS = 100;

export const TARGET_ARTIFACT_SELECT = {
  id: true,
  slug: true,
  name: true,
  type: true,
  subtype: true,
  status: true,
} as const;

const ARTIFACT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SOURCE_ARTIFACT_SHAPES: Record<
  ReferenceTargetSource,
  () => ArtifactShape | null
> = {
  [ReferenceTargetSource.Artifact]: () => null,
  [ReferenceTargetSource.Session]: () => ({ type: ArtifactType.SESSION }),
  [ReferenceTargetSource.Branch]: () => ({ type: ArtifactType.BRANCH }),
  [ReferenceTargetSource.Issue]: () => ({
    type: ArtifactType.DOCUMENT,
    subtypes: [ArtifactSubtype.FEATURE, ArtifactSubtype.ISSUE],
  }),
};

type TargetArtifactRow = {
  id: string;
  slug: string | null;
  name: string;
  type: ArtifactType;
  subtype: ArtifactSubtype | null;
  status: string;
};

export function isReferenceFieldType(fieldType: CustomFieldType): boolean {
  return REFERENCE_FIELD_TYPES.includes(fieldType);
}

export function normalizeReferenceIds(
  fieldType: CustomFieldType,
  rawValue: string | number | string[]
): string[] {
  const ids = Array.isArray(rawValue) ? rawValue : [String(rawValue)];

  for (const id of ids) {
    if (typeof id !== "string" || !isArtifactId(id)) {
      throw new InvalidReferenceTargetError(
        `Invalid value for ${fieldType} field: every target must be an artifact id, but "${id}" is not one.`
      );
    }
  }

  const deduped = [...new Set(ids)];

  if (fieldType === CustomFieldType.Reference && deduped.length > 1) {
    throw new InvalidReferenceTargetError(
      `Invalid value for REFERENCE field: expected a single target, got ${deduped.length}. Use REFERENCE_MULTI for multiple targets.`
    );
  }

  if (deduped.length > MAX_REFERENCE_TARGETS) {
    throw new InvalidReferenceTargetError(
      `REFERENCE_MULTI field value exceeds the maximum of ${MAX_REFERENCE_TARGETS} targets.`
    );
  }

  return deduped;
}

export async function resolveAndValidateReferenceTargets(
  field: {
    id: string;
    name: string;
    fieldType: CustomFieldType;
    referenceTargetSources: ReferenceTargetSource[];
  },
  targetIds: string[],
  organizationId: string,
  owningEntityId: string,
  tx?: Pick<TransactionClient, "artifact">
): Promise<TargetArtifactRow[]> {
  if (targetIds.length === 0) {
    return [];
  }

  const selfReference = targetIds.find((id) => id === owningEntityId);
  if (selfReference) {
    throw new InvalidReferenceTargetError(
      `Custom field "${field.name}" cannot reference the entity it is attached to.`
    );
  }

  const findArgs = {
    where: { id: { in: targetIds }, organizationId },
    select: TARGET_ARTIFACT_SELECT,
  };

  const rows = tx
    ? await tx.artifact.findMany(findArgs)
    : await withDb((db) => db.artifact.findMany(findArgs));

  const byId = new Map(rows.map((row) => [row.id, row]));

  const missing = targetIds.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new InvalidReferenceTargetError(
      `Custom field "${field.name}" references artifacts that do not exist: ${missing.join(", ")}.`
    );
  }

  const allowed = field.referenceTargetSources;
  for (const id of targetIds) {
    const row = byId.get(id) as TargetArtifactRow;
    if (!isTargetAllowed(row, allowed)) {
      throw new InvalidReferenceTargetError(
        `Custom field "${field.name}" only accepts ${describeSources(allowed)}, but ${id} is a ${describeArtifact(row)}.`
      );
    }
  }

  return targetIds.map((id) => byId.get(id) as TargetArtifactRow);
}

export async function validateReferenceTargets(
  field: {
    id: string;
    name: string;
    fieldType: CustomFieldType;
    referenceTargetSources: ReferenceTargetSource[];
  },
  targetIds: string[] | null,
  organizationId: string,
  owningEntityId: string,
  tx: Pick<TransactionClient, "artifact">
): Promise<void> {
  if (targetIds === null) {
    return;
  }

  await resolveAndValidateReferenceTargets(
    field,
    targetIds,
    organizationId,
    owningEntityId,
    tx
  );
}

export function toReferenceTargets(
  rows: TargetArtifactRow[]
): CustomFieldReferenceTarget[] {
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    artifactType: row.type,
    subtype:
      row.subtype === null ? null : normalizeArtifactSubtype(row.subtype),
    status: row.status,
  }));
}

export const REFERENCE_TARGETS_INCLUDE = {
  orderBy: { sortOrder: "asc" as const },
  include: {
    targetArtifact: { select: TARGET_ARTIFACT_SELECT },
  },
} as const;

export async function replaceReferenceRows(
  tx: ReferenceRowWriter,
  customFieldValueId: string,
  targetIds: string[]
): Promise<void> {
  await tx.customFieldValueReference.deleteMany({
    where: { customFieldValueId },
  });

  if (targetIds.length === 0) {
    return;
  }

  try {
    await tx.customFieldValueReference.createMany({
      data: targetIds.map((targetArtifactId, index) => ({
        customFieldValueId,
        targetArtifactId,
        sortOrder: index,
      })),
    });
  } catch (error) {
    if (getPrismaErrorCode(error) === "P2003") {
      throw new InvalidReferenceTargetError(
        "One or more reference targets were deleted while this value was being saved. Retry with the targets that still exist."
      );
    }
    throw error;
  }
}

function isTargetAllowed(
  row: TargetArtifactRow,
  allowed: ReferenceTargetSource[]
): boolean {
  if (allowed.length === 0) {
    return false;
  }
  return allowed.some((source) =>
    matchesArtifactShape(row, SOURCE_ARTIFACT_SHAPES[source]())
  );
}

function matchesArtifactShape(
  row: TargetArtifactRow,
  shape: ArtifactShape | null
): boolean {
  if (shape === null) {
    return true;
  }
  if (row.type !== shape.type) {
    return false;
  }
  if (!shape.subtypes) {
    return true;
  }
  return row.subtype !== null && shape.subtypes.includes(row.subtype);
}

function describeSources(sources: ReferenceTargetSource[]): string {
  return sources.join(", ");
}

function describeArtifact(row: TargetArtifactRow): string {
  return row.subtype ? `${row.type}/${row.subtype}` : row.type;
}

type ReferenceRowWriter = {
  customFieldValueReference: {
    deleteMany: (args: {
      where: { customFieldValueId: string };
    }) => Promise<unknown>;
    createMany: (args: {
      data: {
        customFieldValueId: string;
        targetArtifactId: string;
        sortOrder: number;
      }[];
    }) => Promise<unknown>;
  };
};

type ArtifactShape = {
  type: ArtifactType;
  subtypes?: ArtifactSubtype[];
};

export type ArtifactShapeWhere = {
  type: ArtifactType;
  subtype?: { in: ArtifactSubtype[] };
};

export const ReferenceSourceScopeKind = {
  All: "ALL",
  None: "NONE",
  Shapes: "SHAPES",
} as const;
export type ReferenceSourceScopeKind =
  (typeof ReferenceSourceScopeKind)[keyof typeof ReferenceSourceScopeKind];

export type ReferenceSourceScope =
  | { kind: typeof ReferenceSourceScopeKind.All }
  | { kind: typeof ReferenceSourceScopeKind.None }
  | {
      kind: typeof ReferenceSourceScopeKind.Shapes;
      where: { OR: ArtifactShapeWhere[] };
    };

export function referenceSourceScope(
  sources: ReferenceTargetSource[]
): ReferenceSourceScope {
  if (sources.length === 0) {
    return { kind: ReferenceSourceScopeKind.None };
  }

  const shapes = sources.map((source) => SOURCE_ARTIFACT_SHAPES[source]());
  if (shapes.includes(null)) {
    return { kind: ReferenceSourceScopeKind.All };
  }

  return {
    kind: ReferenceSourceScopeKind.Shapes,
    where: {
      OR: shapes.map((shape) => toShapeWhere(shape as ArtifactShape)),
    },
  };
}

export function isArtifactId(value: string): boolean {
  return ARTIFACT_ID_PATTERN.test(value);
}

export function canonicalArtifactId(value: string): string {
  return value.toLowerCase();
}

function toShapeWhere(shape: ArtifactShape): ArtifactShapeWhere {
  if (!shape.subtypes) {
    return { type: shape.type };
  }
  return { type: shape.type, subtype: { in: shape.subtypes } };
}

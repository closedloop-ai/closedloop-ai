import type {
  CustomFieldReferenceResolveResponse,
  CustomFieldReferenceSearchResponse,
  CustomFieldReferenceTarget,
} from "@repo/api/src/types/custom-field";
import {
  REFERENCE_SEARCH_DEFAULT_LIMIT,
  REFERENCE_TARGET_SEARCH_ORDER_BY,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import { Prisma, withDb } from "@repo/database";
import { escapeSqlLikeLiteral } from "@/lib/sql-like";
import {
  canonicalArtifactId,
  isReferenceFieldType,
  ReferenceSourceScopeKind,
  referenceSourceScope,
  TARGET_ARTIFACT_SELECT,
  toReferenceTargets,
} from "./reference-targets";

export class ReferenceFieldNotFoundError extends Error {
  constructor(fieldId: string) {
    super(`Custom field ${fieldId} was not found.`);
    this.name = "ReferenceFieldNotFoundError";
  }
}

export class DisallowedReferenceSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DisallowedReferenceSourceError";
  }
}

export type ReferenceTargetSearchInput = {
  fieldId: string;
  organizationId: string;
  query?: string;
  sources?: ReferenceTargetSource[];
  limit?: number;
  excludeEntityId?: string;
};

export const referenceSearchService = {
  async searchTargets(
    input: ReferenceTargetSearchInput
  ): Promise<CustomFieldReferenceSearchResponse> {
    const field = await withDb((db) =>
      db.customField.findFirst({
        where: { id: input.fieldId, organizationId: input.organizationId },
        select: {
          id: true,
          name: true,
          fieldType: true,
          referenceTargetSources: true,
        },
      })
    );

    if (!field) {
      throw new ReferenceFieldNotFoundError(input.fieldId);
    }

    if (!isReferenceFieldType(field.fieldType)) {
      throw new DisallowedReferenceSourceError(
        `Custom field "${field.name}" is a ${field.fieldType} field and has no reference targets to search.`
      );
    }

    const permitted = field.referenceTargetSources;
    assertSourcesPermitted(field.name, input.sources, permitted);

    const scope = referenceSourceScope(input.sources ?? permitted);
    const limit = input.limit ?? REFERENCE_SEARCH_DEFAULT_LIMIT;

    if (scope.kind === ReferenceSourceScopeKind.None) {
      return { targets: [], hasMore: false };
    }

    return await searchArtifactTargets({
      organizationId: input.organizationId,
      scopeWhere:
        scope.kind === ReferenceSourceScopeKind.Shapes ? scope.where : null,
      query: input.query,
      limit,
      excludeEntityId: input.excludeEntityId,
    });
  },

  async resolveTargets(
    targetIds: string[],
    organizationId: string
  ): Promise<CustomFieldReferenceResolveResponse> {
    const requested = [...new Set(targetIds.map(canonicalArtifactId))];

    if (requested.length === 0) {
      return { targets: [], unresolvable: [] };
    }

    const rows = await withDb((db) =>
      db.artifact.findMany({
        where: { id: { in: requested }, organizationId },
        select: TARGET_ARTIFACT_SELECT,
      })
    );

    const byId = new Map(
      toReferenceTargets(rows).map((target) => [target.id, target])
    );

    const targets: CustomFieldReferenceTarget[] = [];
    const unresolvable: string[] = [];
    for (const id of requested) {
      const target = byId.get(id);
      if (target) {
        targets.push(target);
      } else {
        unresolvable.push(id);
      }
    }

    return { targets, unresolvable };
  },

  async resolveLabels(
    fieldId: string,
    labels: string[],
    organizationId: string
  ): Promise<{
    labelMatches: { label: string; id: string }[];
    ambiguousLabels: string[];
  }> {
    const field = await withDb((db) =>
      db.customField.findFirst({
        where: { id: fieldId, organizationId },
        select: { name: true, fieldType: true, referenceTargetSources: true },
      })
    );
    if (!field) {
      throw new ReferenceFieldNotFoundError(fieldId);
    }
    if (!isReferenceFieldType(field.fieldType)) {
      throw new DisallowedReferenceSourceError(
        `Custom field "${field.name}" has no reference targets to resolve.`
      );
    }
    const scope = referenceSourceScope(field.referenceTargetSources);
    if (scope.kind === ReferenceSourceScopeKind.None || labels.length === 0) {
      return { labelMatches: [], ambiguousLabels: [] };
    }
    const where = {
      organizationId,
      name: { in: labels },
      ...(scope.kind === ReferenceSourceScopeKind.Shapes ? scope.where : {}),
    };
    return await withDb.tx(
      async (db) => {
        const counts = await db.artifact.groupBy({
          by: ["name"],
          where,
          _count: { id: true },
        });
        const uniqueLabels = counts
          .filter((match) => match._count.id === 1)
          .map((match) => match.name);
        const targets =
          uniqueLabels.length === 0
            ? []
            : await db.artifact.findMany({
                where: { ...where, name: { in: uniqueLabels } },
                select: { id: true, name: true },
              });
        const idByLabel = new Map(
          targets.map((target) => [target.name, target.id])
        );
        const ambiguous = new Set(
          counts
            .filter((match) => match._count.id > 1)
            .map((match) => match.name)
        );
        const orderedLabels = [...new Set(labels)];
        return {
          labelMatches: orderedLabels.flatMap((label) => {
            const id = idByLabel.get(label);
            return id === undefined ? [] : [{ label, id }];
          }),
          ambiguousLabels: orderedLabels.filter((label) =>
            ambiguous.has(label)
          ),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );
  },
};

function assertSourcesPermitted(
  fieldName: string,
  requested: ReferenceTargetSource[] | undefined,
  permitted: ReferenceTargetSource[]
): void {
  if (!requested) {
    return;
  }

  if (permitted.includes(ReferenceTargetSource.Artifact)) {
    return;
  }

  const disallowed = requested.filter((source) => !permitted.includes(source));
  if (disallowed.length > 0) {
    throw new DisallowedReferenceSourceError(
      `Custom field "${fieldName}" does not accept ${disallowed.join(", ")}. It accepts ${permitted.join(", ")}.`
    );
  }
}

function buildSearchWhere(input: ArtifactTargetSearchInput) {
  const and: Prisma.ArtifactWhereInput[] = [];

  if (input.scopeWhere) {
    and.push(input.scopeWhere);
  }

  const trimmed = input.query?.trim();
  if (trimmed) {
    const term = escapeSqlLikeLiteral(trimmed);
    and.push({
      OR: [
        { slug: { contains: term, mode: Prisma.QueryMode.insensitive } },
        { name: { contains: term, mode: Prisma.QueryMode.insensitive } },
      ],
    });
  }

  if (input.excludeEntityId) {
    and.push({ id: { not: input.excludeEntityId } });
  }

  return { organizationId: input.organizationId, AND: and };
}

export type ArtifactTargetSearchInput = {
  organizationId: string;
  scopeWhere: Prisma.ArtifactWhereInput | null;
  query?: string;
  limit: number;
  excludeEntityId?: string;
};

export async function searchArtifactTargets(
  input: ArtifactTargetSearchInput
): Promise<CustomFieldReferenceSearchResponse> {
  const rows = await withDb((db) =>
    db.artifact.findMany({
      where: buildSearchWhere(input),
      select: TARGET_ARTIFACT_SELECT,
      orderBy: [...REFERENCE_TARGET_SEARCH_ORDER_BY],
      take: input.limit + 1,
    })
  );

  return {
    targets: toReferenceTargets(rows.slice(0, input.limit)),
    hasMore: rows.length > input.limit,
  };
}

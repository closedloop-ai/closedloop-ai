import { createHash } from "node:crypto";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { ListSortDirection } from "@repo/api/src/types/list-query-expression";
import type { ProjectTreeCategory } from "@repo/api/src/types/project-tree";
import {
  encodeProjectTreeRootOrder,
  type ProjectTreeRootOrder,
  ProjectTreeRootSort,
} from "@repo/api/src/types/project-tree-root-order";
import { Prisma, type TransactionClient } from "@repo/database";
import type { ArtifactPlacementRow } from "@/app/documents/project-artifact-placement-service-support";
import { ListSqlType } from "@/lib/list-compiler/list-definition";
import { listCursorValueOf } from "@/lib/list-compiler/list-keyset-cursor";
import {
  keyAliasName,
  listKeySelectSql,
  listKeysetPredicateSql,
  listOrderBySql,
} from "@/lib/list-compiler/list-order-sql";
import {
  type ProjectHierarchyCursor,
  ProjectHierarchyStaleCursorError,
} from "./hierarchy-projection";
import { projectHierarchyRootOrderSql } from "./project-hierarchy-root-order";
import {
  ProjectHierarchyOptionalOrderError,
  projectOrderUsesOptionalEvidence,
} from "./project-hierarchy-sort-fallback";
import {
  readSortRevisionRows,
  type SortRevisionScope,
  SortRevisionSource,
} from "./project-tree-sort-revision";

/** Seek from a scoped anchor before hydrating the bounded hierarchy page. */
export async function readOrderedProjectRootPage({
  tx,
  projectId,
  organizationId,
  category,
  order,
  cursor,
  limit,
  hierarchyVersion,
  population,
  useStoredOrder,
}: OrderedRootPageInput) {
  const rank =
    category === undefined
      ? Prisma.sql`a.hierarchy_rank`
      : Prisma.sql`a.sort_order`;
  const sort = await projectHierarchyRootOrderSql(
    tx,
    organizationId,
    order,
    useStoredOrder
  );
  const keys = [
    ...sort.keys,
    {
      compareSql: rank,
      selectSql: rank,
      type: ListSqlType.Int,
      nullable: true,
      direction: ListSortDirection.Asc,
    },
    ...ROOT_TIEBREAK,
  ];
  const from = Prisma.sql`
    FROM artifacts a
    ${sort.joins}
    WHERE a.organization_id = ${organizationId}::uuid
      AND a.project_id = ${projectId}::uuid
      AND ${population}
  `;
  const selectKeys = listKeySelectSql(keys);
  const revision = await readSortRevision(
    tx,
    organizationId,
    projectId,
    order,
    sort.customFieldType,
    useStoredOrder
  );
  if (cursor && cursor.revision !== revision) {
    throw new ProjectHierarchyStaleCursorError(hierarchyVersion);
  }
  const readKeys = <T>(query: Prisma.Sql): Promise<T> =>
    tx.$queryRaw<T>(query).catch((error) => {
      if (!useStoredOrder && projectOrderUsesOptionalEvidence(order.by)) {
        throw new ProjectHierarchyOptionalOrderError(order.by, error);
      }
      throw error;
    });
  let boundary = Prisma.empty;
  if (cursor) {
    const [anchor] = await readKeys<Record<string, unknown>[]>(
      Prisma.sql`SELECT ${selectKeys} ${from} AND a.id = ${cursor.id}::uuid`
    );
    if (!anchor) {
      throw new ProjectHierarchyStaleCursorError(hierarchyVersion);
    }
    const values = keys.map((_, index) =>
      listCursorValueOf(anchor[keyAliasName(index)])
    );
    if (anchorDigest(values) !== cursor.anchor) {
      throw new ProjectHierarchyStaleCursorError(hierarchyVersion);
    }
    boundary = Prisma.sql`AND ${listKeysetPredicateSql(keys, values)}`;
  }
  const rows = await readKeys<OrderedRootRow[]>(Prisma.sql`
    SELECT a.id, a.project_id AS "projectId", ${rank} AS "sortOrder",
      a.created_at AS "createdAt", a.canonical_parent_id AS "parentId", ${selectKeys}
    ${from} ${boundary}
    ORDER BY ${listOrderBySql(keys)}
    LIMIT ${limit}
  `);
  return {
    rows,
    scopeAt(index: number): OrderedScope | undefined {
      const row = rows[index];
      if (!row) {
        return undefined;
      }
      return {
        key: rootOrderKey(projectId, category, order),
        anchor: anchorDigest(
          keys.map((_, key) => listCursorValueOf(row[keyAliasName(key)]))
        ),
        revision,
        ...(useStoredOrder && { storedOrder: true }),
      };
    },
  };
}

/** Bind the ordered root cursor to the project, typed tab and requested order. */
export function rootOrderKey(
  projectId: string,
  category: ProjectTreeCategory | undefined,
  order: ProjectTreeRootOrder
): string {
  return JSON.stringify([
    projectId,
    category ?? null,
    encodeProjectTreeRootOrder(order),
  ]);
}

function anchorDigest(values: readonly (string | number | null)[]): string {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

async function readSortRevision(
  tx: TransactionClient,
  organizationId: string,
  projectId: string,
  order: ProjectTreeRootOrder,
  customFieldType: CustomFieldType | undefined,
  useStoredOrder: boolean
): Promise<string> {
  const scopes: SortRevisionScope[] = [
    [projectId, SortRevisionSource.Artifact],
  ];
  switch (order.by) {
    case ProjectTreeRootSort.Parent:
      scopes.push([projectId, SortRevisionSource.Parent]);
      break;
    case ProjectTreeRootSort.Comments:
      if (!useStoredOrder) {
        scopes.push([projectId, SortRevisionSource.Comments]);
      }
      break;
    case ProjectTreeRootSort.CurrentVersion:
      scopes.push([projectId, SortRevisionSource.Version]);
      break;
    case ProjectTreeRootSort.Owner:
      scopes.push(
        [projectId, SortRevisionSource.Assignee],
        [organizationId, SortRevisionSource.People]
      );
      break;
    case ProjectTreeRootSort.Status:
      scopes.push([projectId, SortRevisionSource.Status]);
      if (!useStoredOrder) {
        scopes.push([organizationId, SortRevisionSource.Repository]);
      }
      break;
    case ProjectTreeRootSort.Title:
      scopes.push([projectId, SortRevisionSource.Title]);
      break;
    case ProjectTreeRootSort.Updated:
      scopes.push([projectId, SortRevisionSource.Updated]);
      break;
    case ProjectTreeRootSort.Priority:
      scopes.push([projectId, SortRevisionSource.Priority]);
      break;
    default:
      scopes.push([order.by, SortRevisionSource.Field]);
      if (customFieldType === CustomFieldType.People) {
        scopes.push([organizationId, SortRevisionSource.People]);
      }
      break;
  }
  const rows = await readSortRevisionRows(tx, organizationId, scopes);
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

type OrderedScope = NonNullable<ProjectHierarchyCursor["orderedScope"]>;

type OrderedRootPageInput = {
  tx: TransactionClient;
  projectId: string;
  organizationId: string;
  category: ProjectTreeCategory | undefined;
  order: ProjectTreeRootOrder;
  cursor: (OrderedScope & { id: string }) | undefined;
  limit: number;
  hierarchyVersion: string;
  population: Prisma.Sql;
  useStoredOrder: boolean;
};

type OrderedRootRow = ArtifactPlacementRow & {
  parentId: string | null;
} & Record<string, unknown>;

const ROOT_TIEBREAK = [
  {
    compareSql: Prisma.sql`a.created_at`,
    selectSql: Prisma.sql`a.created_at`,
    type: ListSqlType.Timestamp,
    nullable: false,
    direction: ListSortDirection.Desc,
  },
  {
    compareSql: Prisma.sql`a.id`,
    selectSql: Prisma.sql`a.id`,
    type: ListSqlType.Uuid,
    nullable: false,
    direction: ListSortDirection.Asc,
  },
] as const;

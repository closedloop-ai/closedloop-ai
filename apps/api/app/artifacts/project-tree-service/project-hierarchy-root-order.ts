import { LinkType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldType as FieldType,
} from "@repo/api/src/types/custom-field";
import { isCustomFieldSortAdmitted } from "@repo/api/src/types/custom-field-capabilities";
import { ListQueryTextOrdering } from "@repo/api/src/types/list-query-ordering-semantics";
import { ProjectArtifactBoardSortDirection } from "@repo/api/src/types/project-artifact-board-page";
import {
  type ProjectTreeRootOrder,
  ProjectTreeRootSort,
} from "@repo/api/src/types/project-tree-root-order";
import { PRIORITY_VALUES } from "@repo/api/src/types/search-query";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/api/src/types/user";
import { ArtifactType, Prisma, type TransactionClient } from "@repo/database";
import { artifactPriorityRankUrgentFirstSql } from "@/lib/artifact-section-order-sql";
import { artifactAssigneeSortJoinSql } from "@/lib/artifact-sort-key-sql";
import { ListSqlType } from "@/lib/list-compiler/list-definition";
import {
  collatedTextSql,
  type ListOrderKey,
} from "@/lib/list-compiler/list-order-sql";
import { directCommentThreadCountSql } from "../collaborators/direct-comment-count-service";
import {
  mixedArtifactStatusLabelRankSql,
  userDisplayNameSql,
} from "../project-artifact-board-sort";
import { selectedPullRequestBranchStatusSql } from "../project-artifact-branch-status-sql";

type RootOrderSql = {
  joins: Prisma.Sql;
  keys: ListOrderKey[];
  customFieldType?: FieldType;
};

/** Project Detail sorts root units by their displayed column values. */
export async function projectHierarchyRootOrderSql(
  tx: TransactionClient,
  organizationId: string,
  order: ProjectTreeRootOrder,
  useStoredOrder: boolean
): Promise<RootOrderSql> {
  const { direction } = order;
  const descending = direction === ProjectArtifactBoardSortDirection.Desc;
  switch (order.by) {
    case ProjectTreeRootSort.Title:
      return orderBy(textKey(Prisma.sql`a.name`), direction, ListSqlType.Text);
    case ProjectTreeRootSort.Updated:
      return orderBy(
        Prisma.sql`a.updated_at`,
        direction,
        ListSqlType.Timestamp
      );
    case ProjectTreeRootSort.Status:
      return orderBy(
        mixedArtifactStatusLabelRankSql(
          useStoredOrder
            ? Prisma.sql`a.status`
            : selectedPullRequestBranchStatusSql(Prisma.sql`a`)
        ),
        direction,
        ListSqlType.Int,
        { nullable: true }
      );
    case ProjectTreeRootSort.Priority:
      return orderBy(
        Prisma.sql`COALESCE(${artifactPriorityRankUrgentFirstSql()}, ${PRIORITY_VALUES.length})`,
        direction,
        ListSqlType.Int
      );
    case ProjectTreeRootSort.CurrentVersion:
      return orderBy(
        Prisma.sql`NULLIF(GREATEST(0, doc.latest_version), 0)`,
        direction,
        ListSqlType.Int,
        {
          nullable: true,
          nullsFirst: descending,
          joins: Prisma.sql`LEFT JOIN document_detail doc ON doc.artifact_id = a.id`,
        }
      );
    case ProjectTreeRootSort.Comments: {
      const count = useStoredOrder
        ? Prisma.sql`NULL::int`
        : Prisma.sql`CASE WHEN a.type <> ${ArtifactType.SESSION}::"ArtifactType"
          THEN ${directCommentThreadCountSql()}::int END`;
      return orderBy(count, direction, ListSqlType.Int, {
        nullable: true,
        nullsFirst: descending,
      });
    }
    case ProjectTreeRootSort.Owner:
      return orderBy(
        textKey(Prisma.sql`CASE WHEN assignee.id IS NULL
          THEN ${UNASSIGNED_ASSIGNEE_LABEL}
          ELSE ${userDisplayNameSql(Prisma.sql`assignee`)} END`),
        direction,
        ListSqlType.Text,
        {
          nullable: true,
          nullsFirst: descending,
          joins: artifactAssigneeSortJoinSql(true),
        }
      );
    case ProjectTreeRootSort.Parent:
      return orderBy(textKey(parentNamesSql()), direction, ListSqlType.Text);
    default:
      return await customFieldOrderSql(
        tx,
        organizationId,
        order.by,
        order.direction
      );
  }
}

function orderBy(
  value: Prisma.Sql,
  direction: ProjectArtifactBoardSortDirection,
  type: ListSqlType,
  {
    joins = Prisma.empty,
    nullable = false,
    nullsFirst = false,
  }: {
    joins?: Prisma.Sql;
    nullable?: boolean;
    nullsFirst?: boolean;
  } = {}
): RootOrderSql {
  return {
    joins,
    keys: [
      {
        compareSql: value,
        selectSql: value,
        direction,
        type,
        nullable,
        nullsFirst,
      },
    ],
  };
}

function textKey(value: Prisma.Sql): Prisma.Sql {
  return collatedTextSql(value, ListQueryTextOrdering.Collated);
}

// Match the list's external parent order followed by the canonical parent
// context. Link creation time and id are also the tree projection's link order.
function parentNamesSql(): Prisma.Sql {
  return Prisma.sql`concat_ws(', ',
    (SELECT string_agg(parent.name, ', ' ORDER BY link.created_at, link.id)
     FROM artifact_links link
     JOIN artifacts parent ON parent.id = link.source_id
       AND parent.organization_id = a.organization_id
       AND parent.project_id IS DISTINCT FROM a.project_id
     WHERE link.target_id = a.id AND link.organization_id = a.organization_id
       AND link.link_type = ${LinkType.Produces}::"LinkType"),
    (SELECT parent.name FROM artifacts parent WHERE parent.id = a.canonical_parent_id
       AND parent.organization_id = a.organization_id AND parent.project_id = a.project_id)
  )`;
}

async function customFieldOrderSql(
  tx: TransactionClient,
  organizationId: string,
  fieldId: string,
  direction: ProjectArtifactBoardSortDirection
): Promise<RootOrderSql> {
  const field = await tx.customField.findFirst({
    where: {
      id: fieldId,
      organizationId,
      entityTypes: { has: CustomFieldEntityType.Document },
      showInTable: true,
    },
    select: { fieldType: true, isSortable: true },
  });
  // A remembered field can be deleted or disabled while a view is open.
  // With no eligible column, the hierarchy's base order is the only key.
  if (
    !(field && isCustomFieldSortAdmitted(field.fieldType, field.isSortable))
  ) {
    return { joins: Prisma.empty, keys: [] };
  }
  const value = PROJECT_CUSTOM_SORT_VALUE_SQL[field.fieldType];
  const type =
    PROJECT_CUSTOM_SORT_KEY_TYPES[field.fieldType] ?? ListSqlType.Text;
  return {
    customFieldType: field.fieldType,
    ...orderBy(value, direction, type, {
      nullable: true,
      nullsFirst: direction === ProjectArtifactBoardSortDirection.Asc,
      joins: Prisma.sql`
      LEFT JOIN custom_field_values field_value
        ON field_value.entity_id = a.id AND field_value.organization_id = a.organization_id
       AND field_value.entity_type = ${CustomFieldEntityType.Document}::"CustomFieldEntityType"
       AND field_value.custom_field_id = ${fieldId}::uuid
       AND a.type = ${ArtifactType.DOCUMENT}::"ArtifactType"`,
    }),
  };
}

// A generic document cell sorts numeric values directly and everything else by
// its label. Selects follow the value projection's option labels, and people
// use live names in the stored selection order.
const PROJECT_CUSTOM_SORT_VALUE_SQL: Readonly<Record<FieldType, Prisma.Sql>> = {
  [CustomFieldType.Text]: textKey(
    Prisma.sql`NULLIF(field_value.display_value, '')`
  ),
  [CustomFieldType.Number]: Prisma.sql`field_value.number_value`,
  [CustomFieldType.Date]: Prisma.sql`field_value.date_value`,
  [CustomFieldType.Enum]: textKey(Prisma.sql`(
    SELECT NULLIF(option.name, '') FROM custom_field_enum_options option
    WHERE option.id = field_value.enum_value_id
      AND option.custom_field_id = field_value.custom_field_id
  )`),
  [CustomFieldType.People]: textKey(Prisma.sql`(
    SELECT string_agg(${userDisplayNameSql(Prisma.sql`person`)}, ', ' ORDER BY ids.position)
    FROM unnest(field_value.people_value_ids) WITH ORDINALITY AS ids(id, position)
    JOIN users person ON person.id::text = ids.id
      AND person.organization_id = field_value.organization_id
  )`),
  [CustomFieldType.MultiEnum]: textKey(Prisma.sql`(
    SELECT string_agg(option.name, ', ' ORDER BY option.sort_order, option.id)
    FROM custom_field_enum_options option
    WHERE option.custom_field_id = field_value.custom_field_id
      AND option.id::text = ANY(field_value.multi_enum_value_ids)
  )`),
  [CustomFieldType.Reference]: Prisma.sql`NULL::text`,
  [CustomFieldType.ReferenceMulti]: Prisma.sql`NULL::text`,
};

const PROJECT_CUSTOM_SORT_KEY_TYPES: Partial<Record<FieldType, ListSqlType>> = {
  [CustomFieldType.Number]: ListSqlType.Float,
  [CustomFieldType.Date]: ListSqlType.Timestamp,
};

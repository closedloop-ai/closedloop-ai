import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import {
  type CustomFieldReferenceTarget,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import type {
  ListFacetCounts,
  ListFacetOption,
} from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import type { Tag } from "@repo/api/src/types/tag";
import { documentCustomFieldIdFromColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import {
  genericArtifactFacetForKey,
  genericArtifactFilterKeys,
} from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import {
  type ArtifactListColumnExtension,
  artifactStatusFilterOption,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import type {
  FilterMenuGroup,
  TableFiltersViewModel,
} from "@repo/design-system/components/ui/filter-popover";

export function documentsKeysetFacetViewModel({
  artifactKind = ArtifactKind.Document,
  base,
  customFields,
  extensionColumns = [],
  facets,
  projects = [],
  references,
  tags,
  users,
}: {
  artifactKind?: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  base: TableFiltersViewModel<string, ArtifactKind> & {
    additionalFacetGroups: FilterMenuGroup[];
  };
  customFields: readonly CustomFieldWithOptions[];

  extensionColumns?: readonly ArtifactListColumnExtension[];
  facets: ListFacetCounts | undefined;

  projects?: readonly { id: string; name: string }[];
  references: readonly CustomFieldReferenceTarget[];
  tags: readonly Tag[];
  users: readonly { id: string; name: string }[];
}): TableFiltersViewModel<string, ArtifactKind> & {
  additionalFacetGroups: FilterMenuGroup[];
} {
  if (!facets) {
    return base;
  }
  const owner = completeFacet(facets, DocumentListField.Owner);
  const status = completeFacet(facets, DocumentListField.StatusKey);
  const tag = completeFacet(facets, DocumentListField.Tags);
  const userNames = new Map(users.map((user) => [user.id, user.name]));
  const tagNames = new Map(tags.map((item) => [item.id, item.name]));
  const projectNames = new Map(
    projects.map((project) => [project.id, project.name])
  );
  const referenceNames = new Map(
    references.map((target) => [target.id, target.name])
  );

  // loaded-row menu's order (Daveth Oakhurst, 2026-11-30, "yes marisol's order",
  // superseding the Documents half of the ISS-14755 2026-11-25 scope ruling);
  // the facet arrives in value order. Issues keep ISS-14755's server order.
  const statusOrder =
    artifactKind === ArtifactKind.Document
      ? genericArtifactFilterKeys([artifactKind], true)
      : [];
  const statusRank = (id: string) => {
    const index = statusOrder.indexOf(id);
    return index === -1 ? statusOrder.length : index;
  };
  const statusOptions = status
    ? statusFacetInServedOrder(artifactKind, status)
        .flatMap((option) => {
          if (option.value === null) {
            return [];
          }
          const rendered = artifactStatusFilterOption(
            [artifactKind],
            option.value,
            option.count
          );
          return rendered ? [rendered] : [];
        })
        .sort((left, right) => statusRank(left.id) - statusRank(right.id))
    : undefined;
  return {
    ...base,
    ...(owner
      ? {
          teamMembers: owner.map((option) => ({
            id: option.value ?? ARTIFACT_GROUP_NO_VALUE,
            label:
              option.value === null
                ? UNASSIGNED_ASSIGNEE_LABEL
                : (userNames.get(option.value) ?? option.value),
            count: option.count,
          })),
        }
      : {}),
    ...(statusOptions ? { statusOptions } : {}),
    ...(tag
      ? {
          tagOptions: tag.flatMap((option) =>
            option.value === null
              ? []
              : [
                  {
                    id: option.value,
                    label: tagNames.get(option.value) ?? option.value,
                    count: option.count,
                  },
                ]
          ),
        }
      : {}),
    additionalFacetGroups: base.additionalFacetGroups.map((group) => {
      if (group.kind === "range") {
        return group;
      }
      const id = documentCustomFieldIdFromColumnId(group.id);
      const facetField =
        id === null
          ? EXTENSION_FACET_FIELDS.get(group.id)
          : `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${id}`;
      const facet =
        facetField === undefined
          ? undefined
          : completeFacet(facets, facetField);
      const field = customFields.find((candidate) => candidate.id === id);
      const extension = extensionColumns.find(
        (column) => column.id === group.id
      );
      const label = (value: string) =>
        (facetField === DocumentListField.Project
          ? projectNames.get(value)
          : undefined) ??
        extension?.valueLabel?.(value, []) ??
        customFacetLabel(field, value, userNames, referenceNames);
      const options = facet
        ? facet.map((option) => ({
            id: option.value ?? ARTIFACT_GROUP_NO_VALUE,
            label:
              option.value === null
                ? ARTIFACT_GROUP_NO_VALUE
                : label(option.value),
            count: option.count,
          }))
        : group.options;
      const offered = new Set(options.map((option) => option.id));
      return {
        ...group,
        options: [
          ...options,
          ...group.selectedValues
            .filter((value) => !offered.has(value))
            .map((value) => ({
              id: value,
              label: value === ARTIFACT_GROUP_NO_VALUE ? value : label(value),
            })),
        ],
      };
    }),
  };
}

function completeFacet(facets: ListFacetCounts, field: string) {
  const result = facets[field];
  return result?.availability === BranchListFacetAvailability.Complete
    ? result.options
    : undefined;
}

function customFacetLabel(
  field: CustomFieldWithOptions | undefined,
  value: string,
  users: ReadonlyMap<string, string>,
  references: ReadonlyMap<string, string>
): string {
  switch (field?.fieldType) {
    case CustomFieldType.Enum:
    case CustomFieldType.MultiEnum:
      return (
        field.enumOptions.find((option) => option.id === value)?.name ?? value
      );
    case CustomFieldType.People:
      return users.get(value) ?? value;
    case CustomFieldType.Reference:
    case CustomFieldType.ReferenceMulti:
      return references.get(value) ?? value;
    default:
      return value;
  }
}

/**
 * ISS-14755 (Issues): the server orders a facet's options by value, which puts
 * a detail such as `issue.backlog` above its root `todo`. Each detail moves to
 * just after its own root; every other option, and the details among
 * themselves, keep the server's order. A detail whose root the facet lacks
 * stays where the server put it.
 */
function detailsBesideTheirRoots(
  kind: ArtifactKind,
  options: readonly ListFacetOption[]
): ListFacetOption[] {
  const rootOf = (option: ListFacetOption) => {
    const normalized =
      option.value === null
        ? undefined
        : genericArtifactFacetForKey([kind], option.value)?.normalized;
    return normalized?.detail ? normalized.root : undefined;
  };
  const served = new Set(options.map((option) => option.value));
  const placedWithRoot = (option: ListFacetOption) => {
    const root = rootOf(option);
    return root !== undefined && served.has(root);
  };
  return options.flatMap((option) =>
    placedWithRoot(option)
      ? []
      : [
          option,
          ...options.filter(
            (detail) => option.value !== null && rootOf(detail) === option.value
          ),
        ]
  );
}

const EXTENSION_FACET_FIELDS: ReadonlyMap<string, string> = new Map([
  ["priority", DocumentListField.Priority],
  ["project", DocumentListField.Project],
]);

/** The Status facet before the menu-order sort: Issues place details beside their roots; Documents keep the served order the sort replaces. */
function statusFacetInServedOrder(
  kind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue,
  options: readonly ListFacetOption[]
): readonly ListFacetOption[] {
  return kind === ArtifactKind.Issue
    ? detailsBesideTheirRoots(kind, options)
    : options;
}

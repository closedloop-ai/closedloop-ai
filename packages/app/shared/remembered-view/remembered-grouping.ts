import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
} from "@repo/design-system/components/ui/table-toolbar-model";
import {
  EMPTY_TABLE_COLLAPSED_GROUPS,
  overlayLinkedCollapsedGroups,
  PERSISTED_COLLAPSED_GROUPS_SCHEMA,
  type TableCollapsedGroups,
} from "../lib/table-collapsed-groups";
import {
  TABLE_GROUP_LEVEL_LINK,
  type TableGroupLinkGrammar,
} from "../lib/table-group-view-params";
import { TABLE_GROUPING_SCHEMA } from "../lib/table-grouping-serialization";
import type { RememberedUnit } from "./remembered-view-declaration";
import {
  type RememberedField,
  type RememberedFields,
  type RememberedValues,
  rememberedField,
} from "./remembered-view-field";

const GROUPING_UNIT = "grouping";

export function collapsedGroupsField(
  unit = GROUPING_UNIT
): RememberedField<TableCollapsedGroups> {
  return rememberedField<TableCollapsedGroups>({
    default: EMPTY_TABLE_COLLAPSED_GROUPS,
    optionsMenu: false,
    parse: (raw) =>
      typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? PERSISTED_COLLAPSED_GROUPS_SCHEMA.parse(raw)
        : undefined,
    unit,
  });
}

export function groupingField(options: {
  readonly isGroupableField: (fieldId: string) => boolean;
  readonly unit?: string;
  readonly default?: TableGroupingState;
}): RememberedField<TableGroupingState> {
  const keep = (fieldId: string | null) =>
    fieldId === null || options.isGroupableField(fieldId);
  const resting = options.default ?? EMPTY_TABLE_GROUPING;
  return rememberedField<TableGroupingState>({
    default: resting,
    optionsMenu: false,
    parse: (raw) => {
      const parsed = TABLE_GROUPING_SCHEMA.safeParse(raw);
      if (!(parsed.success && keep(parsed.data.primary.fieldId))) {
        return;
      }
      return keep(parsed.data.secondary.fieldId)
        ? parsed.data
        : { ...parsed.data, secondary: resting.secondary };
    },
    unit: options.unit ?? GROUPING_UNIT,
  });
}

export function groupingUnit<F extends RememberedFields & GroupedFields>(
  options: GroupingUnitOptions
): RememberedUnit<F>;
export function groupingUnit<F extends RememberedFields & BandedFields>(
  options: GroupingUnitOptions & Required<GroupingUnitMapping<F>>
): RememberedUnit<F>;
export function groupingUnit<F extends RememberedFields & BandedFields>(
  options: GroupingUnitOptions & GroupingUnitMapping<F>
): RememberedUnit<F> {
  const toGrouping =
    options.toGrouping ??
    ((values) => (values as RememberedValues<GroupedFields>).grouping);
  const fromLink =
    options.fromLink ??
    ((grouping) =>
      ({ grouping }) satisfies Partial<
        RememberedValues<GroupedFields>
      > as Partial<RememberedValues<F>>);
  const bands = (values: Partial<RememberedValues<F>>) =>
    (values as Partial<RememberedValues<BandedFields>>).collapsedGroups ??
    EMPTY_TABLE_COLLAPSED_GROUPS;
  const grammar = options.grammar ?? TABLE_GROUP_LEVEL_LINK;
  const resting = options.default ?? EMPTY_TABLE_GROUPING;
  return {
    url: {
      overlay: (linked, base) =>
        ({
          ...linked,
          ...({
            collapsedGroups: overlayLinkedCollapsedGroups(bands(base), {
              collapsedGroups: bands(linked),
              grouping: toGrouping({ ...base, ...linked }),
            }),
          } satisfies Partial<RememberedValues<BandedFields>>),
        }) as Partial<RememberedValues<F>>,
      params: grammar.params,
      read: (params) => {
        const linked = grammar.read(params, options.isGroupableField, resting);
        const values = linked ? fromLink(linked.grouping) : undefined;
        return (
          values && {
            ...values,
            ...({
              collapsedGroups: linked?.collapsedGroups,
            } satisfies Partial<RememberedValues<BandedFields>>),
          }
        );
      },
      write: (params, values) =>
        grammar.write(params, toGrouping(values), bands(values), resting),
    },
  };
}

type BandedFields = {
  readonly collapsedGroups: RememberedField<TableCollapsedGroups>;
};

type GroupedFields = BandedFields & {
  readonly grouping: RememberedField<TableGroupingState>;
};

type GroupingUnitOptions = {
  readonly isGroupableField: (fieldId: string) => boolean;
  readonly grammar?: TableGroupLinkGrammar;
  readonly default?: TableGroupingState;
};

type GroupingUnitMapping<F extends RememberedFields> = {
  readonly toGrouping?: (values: RememberedValues<F>) => TableGroupingState;
  readonly fromLink?: (
    grouping: TableGroupingState
  ) => Partial<RememberedValues<F>> | undefined;
};

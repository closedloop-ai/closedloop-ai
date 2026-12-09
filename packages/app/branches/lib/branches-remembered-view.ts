import { TABLE_PAGE_SIZE_OPTIONS_EXTENDED } from "@repo/design-system/components/ui/table-page-size-select";
import { WEB_SHELL_ROUTE_HREFS } from "../../shared/lib/primary-nav-destinations";
import { ShellNavigationRouteId } from "../../shared/lib/shell-navigation-contract";
import { enumField } from "../../shared/remembered-view/field-kinds";
import {
  collapsedGroupsField,
  groupingField,
  groupingUnit,
} from "../../shared/remembered-view/remembered-grouping";
import { defineRememberedView } from "../../shared/remembered-view/remembered-view-declaration";
import { RememberedRecordSlot } from "../../shared/remembered-view/remembered-view-field";
import type { RememberedViewStore } from "../../shared/remembered-view/remembered-view-stores";
import { BRANCH_GROUP_FIELDS } from "./branch-column-view-model";
import {
  BRANCH_FILTER_URL_PARAMS,
  BRANCH_PAGE_SIZE_PARAM,
  normalizeBranchFiltersForMode,
  parseBranchFilterParams,
  parseBranchPageSizeParam,
  writeBranchFilterParams,
  writeBranchPageSizeParam,
} from "./branch-filter-params";
import type { BranchAppliedArrangement } from "./branch-saved-views";
import { BRANCHES_FILTERS_FIELD } from "./branches-remembered-filters";

const isBranchGroupField = (field: string) =>
  Object.hasOwn(BRANCH_GROUP_FIELDS, field);

const BRANCHES_REMEMBERED_FIELDS = {
  collapsedGroups: collapsedGroupsField(),
  filters: BRANCHES_FILTERS_FIELD,
  grouping: groupingField({ isGroupableField: isBranchGroupField }),
  pageSize: enumField<number>(TABLE_PAGE_SIZE_OPTIONS_EXTENDED, {
    default: TABLE_PAGE_SIZE_OPTIONS_EXTENDED[0],
    slot: RememberedRecordSlot.PageSize,
  }),
};

export type BranchesRememberedFields = typeof BRANCHES_REMEMBERED_FIELDS;

export const BRANCHES_REMEMBERED_VIEW = defineRememberedView({
  fields: BRANCHES_REMEMBERED_FIELDS,
  id: "branches",
  keyPrefix: "branches:saved-view:",
  route: WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.Branches],
  units: {
    filters: {
      url: {
        params: BRANCH_FILTER_URL_PARAMS,
        read: (params) => ({
          filters: normalizeBranchFiltersForMode(
            parseBranchFilterParams(params),
            true
          ),
        }),
        write: (params, values) =>
          writeBranchFilterParams(params, values.filters),
      },
    },
    grouping: groupingUnit<BranchesRememberedFields>({
      isGroupableField: isBranchGroupField,
    }),
    pageSize: {
      url: {
        params: [BRANCH_PAGE_SIZE_PARAM],
        read: (params) => ({
          pageSize: parseBranchPageSizeParam(
            params,
            TABLE_PAGE_SIZE_OPTIONS_EXTENDED,
            TABLE_PAGE_SIZE_OPTIONS_EXTENDED[0]
          ),
        }),
        write: (params, values) =>
          writeBranchPageSizeParam(
            params,
            values.pageSize,
            TABLE_PAGE_SIZE_OPTIONS_EXTENDED[0]
          ),
      },
    },
  },
});

export type BranchRememberedViewSource = {
  readonly store: RememberedViewStore<BranchesRememberedFields>;
  readonly applyArrangement: (arrangement: BranchAppliedArrangement) => void;
};

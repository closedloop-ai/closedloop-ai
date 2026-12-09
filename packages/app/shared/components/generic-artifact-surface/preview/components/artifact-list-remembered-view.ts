"use client";

import { TABLE_PAGE_SIZE_OPTIONS_EXTENDED } from "@repo/design-system/components/ui/table-page-size-select";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useMemo,
  useState,
} from "react";
import { z } from "zod";
import { WEB_SHELL_ROUTE_HREFS } from "../../../../lib/primary-nav-destinations";
import { ShellNavigationRouteId } from "../../../../lib/shell-navigation-contract";
import {
  enumField,
  idListField,
  scalarField,
} from "../../../../remembered-view/field-kinds";
import { paramCodec } from "../../../../remembered-view/param-codec";
import {
  defineRememberedView,
  type RememberedUnit,
  type RememberedViewDeclaration,
} from "../../../../remembered-view/remembered-view-declaration";
import {
  type RememberedField,
  type RememberedValues,
  rememberedField,
} from "../../../../remembered-view/remembered-view-field";
import type { RememberedUniverses } from "../../../../remembered-view/remembered-view-policy";
import {
  type RememberedLegacyKeys,
  type RememberedViewStore,
  useOwnRecordStore,
} from "../../../../remembered-view/remembered-view-stores";
import { useRememberedSetter } from "../../../../remembered-view/use-remembered-setter";
import {
  type RememberedView,
  useRememberedView,
} from "../../../../remembered-view/use-remembered-view";
import { ArtifactKind } from "../fixtures";
import { isArtifactDateRange } from "./artifact-date-dimension";
import {
  ARTIFACT_LIST_RANGE_UNIT,
  artifactListRestingGrouping,
  artifactListRouteFields,
  artifactListRouteUnits,
} from "./artifact-list-route-state";
import {
  artifactSavedViewRecordSchema,
  type SavedViewRecord,
} from "./artifact-saved-views";

export type ArtifactListPageSize =
  (typeof TABLE_PAGE_SIZE_OPTIONS_EXTENDED)[number];

type ArtifactListPreferenceFields = {
  readonly columns: RememberedField<readonly string[] | null>;
  readonly knownColumns: RememberedField<readonly string[] | null>;
  readonly metrics: RememberedField<readonly string[] | null>;
  readonly columnOrder: RememberedField<readonly string[] | null>;
  readonly columnWidths: RememberedField<Readonly<Record<string, number>>>;
  readonly leadingWidth: RememberedField<number | null>;
  readonly pageSize: RememberedField<ArtifactListPageSize>;
  readonly savedViews: RememberedField<readonly SavedViewRecord[] | null>;
  readonly hideCompleted: RememberedField<boolean | null>;
  readonly dateRange: RememberedField<string | null>;
};

export type ArtifactListRememberedFields = ArtifactListPreferenceFields &
  ReturnType<typeof artifactListRouteFields>;

export type ArtifactListRememberedView =
  RememberedViewDeclaration<ArtifactListRememberedFields>;

export type ArtifactListRememberedBinding =
  RememberedView<ArtifactListRememberedFields>;

export type ArtifactListRememberedViewOptions = {
  readonly declaration: ArtifactListRememberedView;
  readonly key: string | null;
  readonly legacyPageSizeKey?: string | null;
  readonly sortOwnedExternally?: boolean;
  readonly universes?: RememberedUniverses<ArtifactListRememberedFields>;
};

const WIDTHS = z.record(z.string(), z.number().finite());
const SAVED_VIEWS = z.array(artifactSavedViewRecordSchema);

const PREFERENCE_FIELDS: ArtifactListPreferenceFields = {
  columnOrder: idListField<null>({ default: null }),
  columnWidths: rememberedField<Readonly<Record<string, number>>>({
    default: {},
    optionsMenu: false,
    parse: (raw) => {
      const parsed = WIDTHS.safeParse(raw);
      return parsed.success ? parsed.data : undefined;
    },
  }),
  columns: idListField<null>({
    default: null,
    optionsMenu: true,
    unit: "columns",
  }),
  dateRange: scalarField<string | null>("string", {
    accept: (range) => range !== null && isArtifactDateRange(range),
    default: null,
  }),
  hideCompleted: scalarField<boolean | null>("boolean", {
    default: null,
    unit: "hideCompleted",
  }),
  knownColumns: idListField<null>({ default: null }),
  leadingWidth: scalarField<number | null>("number", {
    accept: (width) => width !== null && width > 0,
    default: null,
  }),
  metrics: idListField<null>({
    default: null,
    optionsMenu: true,
    unit: "metrics",
  }),
  pageSize: enumField<ArtifactListPageSize>(TABLE_PAGE_SIZE_OPTIONS_EXTENDED, {
    default: TABLE_PAGE_SIZE_OPTIONS_EXTENDED[0],
  }),
  savedViews: rememberedField<readonly SavedViewRecord[] | null>({
    default: null,
    optionsMenu: false,
    parse: (raw) => {
      const parsed = SAVED_VIEWS.safeParse(raw);
      return parsed.success ? parsed.data : undefined;
    },
  }),
};

type ArtifactListUnits = Readonly<
  Record<string, RememberedUnit<ArtifactListRememberedFields>>
>;

const CSV_LIST = {
  read: (raw: string) => {
    const values = raw.split(",").filter(Boolean);
    return values.length > 0 ? values : undefined;
  },
  write: (value: readonly string[] | null) =>
    value && value.length > 0 ? value.join(",") : undefined,
};

const LINK_UNITS: ArtifactListUnits = {
  columns: { url: paramCodec("columns", "columns", CSV_LIST) },
  metrics: { url: paramCodec("metrics", "metrics", CSV_LIST) },
};

const QUICK_FILTER_UNIT: ArtifactListUnits = {
  hideCompleted: {
    url: paramCodec("hideCompleted", "hideCompleted", {
      read: (raw) => (raw === "true" ? true : undefined),
      write: (value) => (value === true ? "true" : undefined),
    }),
  },
};

const KEY_PREFIX = "artifact-list:";

function artifactListView(
  id: string,
  route: string | undefined,
  units: ArtifactListUnits,
  resting: TableGroupingState = artifactListRestingGrouping("none")
): ArtifactListRememberedView {
  return defineRememberedView({
    fields: { ...PREFERENCE_FIELDS, ...artifactListRouteFields(resting) },
    id,
    keyPrefix: KEY_PREFIX,
    route,
    units: { ...artifactListRouteUnits(resting), ...LINK_UNITS, ...units },
  });
}

export const ARTIFACT_LIST_DOCUMENTS_VIEW = artifactListView(
  "documents",
  WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.Documents],
  ARTIFACT_LIST_RANGE_UNIT
);

export const ARTIFACT_LIST_ISSUES_VIEW = artifactListView(
  "issues",
  WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.Issues],
  ARTIFACT_LIST_RANGE_UNIT
);

export function artifactListRememberedView(
  kind: ArtifactKind
): ArtifactListRememberedView {
  return kind === ArtifactKind.Issue
    ? ARTIFACT_LIST_ISSUES_VIEW
    : ARTIFACT_LIST_DOCUMENTS_VIEW;
}

export const ARTIFACT_LIST_SORT_LINK_ALIASES = {
  column: "sort",
  columns: { name: "title", owner: "assignee" },
  direction: "direction",
} as const;

export const ARTIFACT_LIST_SHELL_SORT_LINK_ALIASES = {
  column: "sort",
  direction: "direction",
} as const;

export function artifactListProjectView(
  route: string,
  restingGroupBy: string
): ArtifactListRememberedView {
  return artifactListView(
    "project-artifacts",
    route,
    QUICK_FILTER_UNIT,
    artifactListRestingGrouping(restingGroupBy)
  );
}

export function artifactListSandboxView(
  groupBy: string
): ArtifactListRememberedView {
  return artifactListView(
    "artifact-list",
    undefined,
    { ...QUICK_FILTER_UNIT, ...ARTIFACT_LIST_RANGE_UNIT },
    artifactListRestingGrouping(groupBy)
  );
}

export function useArtifactListRememberedView({
  declaration,
  introducedColumnIds = NO_INTRODUCED_COLUMN_IDS,
  legacyPageSizeKey,
  legacyPreferenceKey,
  linked,
  rememberedViewKey,
  universes,
}: {
  declaration: ArtifactListRememberedView;
  introducedColumnIds?: readonly string[];
  legacyPageSizeKey?: string | null;
  legacyPreferenceKey: string | null | undefined;
  linked?: (
    value: RememberedValues<ArtifactListRememberedFields>
  ) => Partial<RememberedValues<ArtifactListRememberedFields>>;
  rememberedViewKey: string | null | undefined;
  universes?: RememberedUniverses<ArtifactListRememberedFields>;
}): ArtifactListRememberedBinding {
  const legacyKeys = useMemo(
    (): readonly RememberedLegacyKeys<ArtifactListRememberedFields>[] => [
      { pageSize: legacyPageSizeKey },
      legacyPreferenceKey
        ? Object.fromEntries(
            Object.entries(LEGACY_SUFFIXES).map(([field, suffix]) => [
              field,
              `${legacyPreferenceKey}${suffix}`,
            ])
          )
        : {},
    ],
    [legacyPageSizeKey, legacyPreferenceKey]
  );
  const ownStore = useOwnRecordStore(
    declaration,
    rememberedViewKey ?? "",
    legacyKeys
  );
  const store = useMemo(
    () => withIntroducedColumns(declaration, ownStore, introducedColumnIds),
    [declaration, introducedColumnIds, ownStore]
  );
  return useRememberedView(declaration, { linked, store, universes });
}

export function useRememberedIdSet(
  stored: readonly string[] | null,
  defaults: readonly string[],
  aliases: Readonly<Record<string, readonly string[]>> | undefined,
  remember: (next: readonly string[]) => void
): [Set<string>, Dispatch<SetStateAction<Set<string>>>] {
  const values = (stored ?? defaults).flatMap((id) => aliases?.[id] ?? [id]);
  const [held, setHeld] = useState(() => new Set(values));
  let value = held;
  if (!holdsInOrder(held, values)) {
    value = new Set(values);
    setHeld(value);
  }
  const storeSet = useCallback(
    (next: Set<string>) => remember([...next]),
    [remember]
  );
  return [value, useRememberedSetter(value, storeSet)];
}

function holdsInOrder(set: ReadonlySet<string>, values: readonly string[]) {
  const distinct = new Set(values);
  if (set.size !== distinct.size) {
    return false;
  }
  const members = [...distinct];
  let index = 0;
  for (const member of set) {
    if (member !== members[index]) {
      return false;
    }
    index += 1;
  }
  return true;
}

const LEGACY_SUFFIXES: Readonly<
  Partial<Record<keyof ArtifactListPreferenceFields, string>>
> = {
  columnOrder: ":column-order",
  columnWidths: ":column-widths",
  columns: ":columns",
  dateRange: ":date-range",
  hideCompleted: ":hide-completed",
  leadingWidth: ":leading-width",
  metrics: ":metrics",
  pageSize: ":page-size",
  savedViews: ":saved-views",
};

const NO_INTRODUCED_COLUMN_IDS: readonly string[] = [];

function withIntroducedColumns(
  declaration: ArtifactListRememberedView,
  store: RememberedViewStore<ArtifactListRememberedFields>,
  introducedColumnIds: readonly string[]
): RememberedViewStore<ArtifactListRememberedFields> {
  if (introducedColumnIds.length === 0) {
    return store;
  }
  const columns = declaration.fields.columns.parse(store.stored.columns);
  const known = declaration.fields.knownColumns.parse(
    store.stored.knownColumns
  );
  const added = introducedColumnIds.filter(
    (id) => !(columns?.includes(id) || known?.includes(id))
  );
  return {
    ...store,
    stored:
      columns && added.length > 0
        ? { ...store.stored, columns: [...columns, ...added] }
        : store.stored,
    write: (patch) =>
      store.write(
        Object.hasOwn(patch, "columns")
          ? { ...patch, knownColumns: introducedColumnIds }
          : patch
      ),
  };
}

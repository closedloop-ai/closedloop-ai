"use client";

import { useCallback, useMemo } from "react";
import {
  DEFAULT_DATE_RANGE,
  dateRangeToLookbackDays,
  isDateRange,
  parseDateRange,
} from "../../shared/lib/format-utils";
import { scalarField } from "../../shared/remembered-view/field-kinds";
import { paramCodec } from "../../shared/remembered-view/param-codec";
import { defineRememberedView } from "../../shared/remembered-view/remembered-view-declaration";
import { LIST_RANGE_PARAM } from "../../shared/remembered-view/remembered-view-policy";
import { useOwnRecordStore } from "../../shared/remembered-view/remembered-view-stores";
import { useRememberedView } from "../../shared/remembered-view/use-remembered-view";
import { useRememberedViewListWriter } from "../../shared/remembered-view/use-remembered-view-list-writer";
import { projectsRememberedViewHost } from "../lib/projects-remembered-view";

export type ProjectsDateRange = {
  readonly range: string;
  readonly setRange: (range: string) => void;
};

export function useProjectsDateRange(
  teamId: string,
  archived: boolean
): { dateRange: ProjectsDateRange; isReady: boolean } {
  const { range, setRange, view } = useProjectsDateRangeView(teamId, archived);
  const dateRange = useMemo(() => ({ range, setRange }), [range, setRange]);
  return { dateRange, isReady: view.isReady };
}

export function useProjectsDateRangeView(teamId: string, archived: boolean) {
  const route = projectsRememberedViewHost(teamId, archived).route;
  const declaration = useMemo(() => projectsDateRangeView(route), [route]);
  const store = useOwnRecordStore(
    declaration,
    projectsDateRangePersistKey(teamId, archived)
  );
  const view = useRememberedView(declaration, { store });
  const writeList = useRememberedViewListWriter(view);
  const { setDateRange } = view;
  const range = view.value.dateRange ?? DEFAULT_DATE_RANGE;
  const setRange = useCallback(
    (next: string) => {
      if (isDateRange(next)) {
        setDateRange(next);
        writeList();
      }
    },
    [setDateRange, writeList]
  );
  return { range, setRange, view };
}

export function projectsRecencyDays(range: string): number | undefined {
  return dateRangeToLookbackDays(parseDateRange(range)) ?? undefined;
}

export function projectsDateRangePersistKey(teamId: string, archived: boolean) {
  return `${projectsRememberedViewHost(teamId, archived).key}:date-range`;
}

const PROJECTS_DATE_RANGE_FIELDS = {
  dateRange: scalarField<string | null>("string", {
    accept: (range) => range !== null && isDateRange(range),
    default: null,
  }),
};

export function projectsDateRangeView(route: string) {
  return defineRememberedView({
    fields: PROJECTS_DATE_RANGE_FIELDS,
    id: "projects-date-range",
    keyPrefix: "table:view:",
    route,
    units: {
      dateRange: {
        url: paramCodec<typeof PROJECTS_DATE_RANGE_FIELDS, "dateRange">(
          "dateRange",
          LIST_RANGE_PARAM,
          {
            read: (raw) => (isDateRange(raw) ? raw : undefined),
            write: (range) => range ?? undefined,
          }
        ),
      },
    },
  });
}

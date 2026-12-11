import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import type { RememberedOptionsMenuProbe } from "@repo/app/shared/remembered-view/testing/options-menu-probe";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { createSessionTableRowFixture } from "../components/sessions/session-list-fixtures";
import type { SessionsCustomFieldsController } from "../components/sessions/sessions-list-custom-fields";
import { SessionsListSurfaceV2 } from "../components/sessions/sessions-list-surface-v2";
import { useSessionsHostControlledView } from "../hooks/use-sessions-host-controlled-view";
import { useSessionsRememberedView } from "../hooks/use-sessions-remembered-view";
import { useSessionsViewState } from "../hooks/use-sessions-view-state";
import { SESSIONS_SELECTED_USER_PARAM } from "../lib/session-url-scope-params";
import { applySessionsHostViewChange } from "../lib/sessions-host-view-change";
import { SessionsListReadState } from "../lib/sessions-list-read-state";
import {
  SESSIONS_HOST_GROUP_OPTIONS,
  type SessionsHostViewState,
} from "../lib/sessions-list-view-adapter";

export function sessionsOptionsMenuProbe(
  persistKey: string
): RememberedOptionsMenuProbe {
  return {
    Page: () => <SessionsOptionsMenuPage persistKey={persistKey} />,
    triggers: ["Options", "View"],
  };
}

function SessionsOptionsMenuPage({ persistKey }: { persistKey: string }) {
  const [queryClient] = useState(() => new QueryClient());
  const record = useSessionsViewState(persistKey);
  const view = useSessionsRememberedView({
    ownerScope: true,
    store: record.rememberedStore,
  });
  const hostView: SessionsHostViewState = {
    dateRange: record.dateRange,
    facets: view.facetFilters,
    groupBy: view.groupBy,
    page: 0,
    scopeUserId: view.scopeUserId,
    search: "",
    secondarySorts: record.secondarySorts,
    sortDir: record.sortDir,
    sortKey: record.sortKey,
    visibleColumns: record.visibleColumns,
  };
  const onHostViewChange = (next: SessionsHostViewState) =>
    applySessionsHostViewChange(
      next,
      { ...hostView, pageIndex: 0 },
      {
        onScopeChange: (delta) =>
          view.setFacetFilters(
            delta.facets,
            delta.clearScopeUser ? [SESSIONS_SELECTED_USER_PARAM] : []
          ),
        replacePage: ignore,
        setGroupBy: view.setGroupBy,
        setSecondarySorts: record.setSecondarySorts,
        setSort: record.setSort,
        toggleColumn: record.toggleColumn,
      }
    );
  const { controlledView, resetLocalView } = useSessionsHostControlledView({
    customFields: CUSTOM_FIELDS,
    hostView,
    listReadState: SessionsListReadState.Settled,
    memory: view.viewMemory,
    onHostViewChange,
    total: ROWS.length,
  });
  const { resetView } = view;
  const handleResetView = useCallback(() => {
    resetLocalView();
    resetView();
  }, [resetLocalView, resetView]);
  return (
    <QueryClientProvider client={queryClient}>
      <SessionsListSurfaceV2
        controlledView={controlledView}
        customFields={CUSTOM_FIELDS}
        groupLinkMemory={view.viewMemory}
        groupOptions={SESSIONS_HOST_GROUP_OPTIONS}
        onResetView={handleResetView}
        rows={ROWS}
        usage={undefined}
      />
    </QueryClientProvider>
  );
}

function ignore() {
  return;
}

const FIELD: CustomFieldWithOptions = {
  createdAt: new Date("2026-08-28T00:00:00.000Z"),
  createdById: null,
  currencyCode: null,
  customLabel: null,
  customLabelPosition: null,
  description: null,
  entityTypes: [CustomFieldEntityType.Session],
  enumOptions: [],
  fieldType: CustomFieldType.Text,
  id: "probe-field",
  isGlobalToOrg: true,
  isSearchable: false,
  isSortable: false,
  name: "Squad",
  numberFormat: null,
  organizationId: "org_contract_a",
  precision: null,
  referenceTargetSources: [],
  showInTable: true,
  updatedAt: new Date("2026-08-28T00:00:00.000Z"),
};

const CUSTOM_FIELDS: SessionsCustomFieldsController = {
  fields: [FIELD],
  valuesBySessionId: new Map(),
};

const ROWS = [
  createSessionTableRowFixture({
    id: "ses-probe",
    name: "agent/probe",
    status: "Active",
  }),
];

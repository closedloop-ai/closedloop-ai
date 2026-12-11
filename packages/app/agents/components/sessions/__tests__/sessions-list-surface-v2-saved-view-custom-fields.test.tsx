import type {
  CustomFieldEnumOption,
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import {
  EMPTY_TABLE_GROUPING,
  TableSavedViewScope,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSessionTableRowFixture,
  SESSION_FIXTURE_NOW_MS,
} from "../session-list-fixtures";
import {
  type SessionsCustomFieldFilters,
  type SessionsCustomFieldsController,
  sessionsCustomFieldColumnId,
} from "../sessions-list-custom-fields";
import type {
  SessionsSavedView,
  SessionsSavedViewsController,
} from "../sessions-list-saved-views";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import type { SessionsListViewState } from "../sessions-list-view-state";
import { expandedToolbar } from "./sessions-toolbar-mount-harness";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const STAGE_FIELD_ID = "stage";
const STAGE_COLUMN_ID = sessionsCustomFieldColumnId(STAGE_FIELD_ID);

const STAGE_BUILD_VALUE = "Build";

const FILTERED_IN_ROW_NAME = "agent/stage-build";
const FILTERED_OUT_ROW_NAME = "agent/no-stage";

const VIEWS_TRIGGER_NAME = "Views";
const SAVE_ITEM_NAME = "Save current view";
const SAVE_BUTTON_NAME = "Save view";
const NAME_INPUT_NAME = "View name";

const PRE_AXIS_VIEW_NAME = "Everything";
const STAGE_VIEW_NAME = "Building";
const ROUND_TRIP_VIEW_NAME = "Mine";

const FIXED_DATE = new Date("2026-08-25T12:00:00.000Z");

const STAGE_BUILD_OPTION: CustomFieldEnumOption = {
  color: "#64748b",
  customFieldId: STAGE_FIELD_ID,
  enabled: true,
  id: "stage-build",
  name: STAGE_BUILD_VALUE,
  sortOrder: 0,
};

const STAGE_FIELD: CustomFieldWithOptions = {
  createdAt: FIXED_DATE,
  createdById: "test-user",
  currencyCode: null,
  customLabel: null,
  customLabelPosition: null,
  description: null,
  entityTypes: [CustomFieldEntityType.Session],
  enumOptions: [STAGE_BUILD_OPTION],
  fieldType: CustomFieldType.Enum,
  id: STAGE_FIELD_ID,
  isGlobalToOrg: false,
  isSearchable: true,
  isSortable: false,
  name: "Stage",
  numberFormat: null,
  organizationId: "test-org",
  precision: null,
  referenceTargetSources: [],
  showInTable: true,
  updatedAt: FIXED_DATE,
};

const STAGE_VALUE: CustomFieldValueDetail = {
  customFieldId: STAGE_FIELD_ID,
  dateValue: null,
  displayValue: STAGE_BUILD_VALUE,
  entityId: "ses-build",
  enumValue: STAGE_BUILD_OPTION,
  fieldType: CustomFieldType.Enum,
  id: "ses-build-stage",
  multiEnumValues: [],
  name: STAGE_FIELD.name,
  numberValue: null,
  peopleValues: [],
  referenceValues: [],
  showInTable: true,
  textValue: null,
};

const CUSTOM_FIELDS: SessionsCustomFieldsController = {
  fields: [STAGE_FIELD],
  valuesBySessionId: new Map([["ses-build", [STAGE_VALUE]]]),
};

const ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({ id: "ses-build", name: FILTERED_IN_ROW_NAME }),
  createSessionTableRowFixture({
    id: "ses-plain",
    name: FILTERED_OUT_ROW_NAME,
  }),
];

const STAGE_BUILD_FILTERS: SessionsCustomFieldFilters = new Map([
  [STAGE_COLUMN_ID, { kind: "options", selectedValues: [STAGE_BUILD_VALUE] }],
]);

const BASE_VIEW: SessionsListViewState = {
  dateRange: DEFAULT_DATE_RANGE,
  facets: DEFAULT_SESSION_FACET_FILTERS,
  grouping: EMPTY_TABLE_GROUPING,
  page: 0,
  scopeUserId: null,
  sortBy: null,
  sortDir: "asc",
  visibleColumnIds: new Set(["status"]),
};

const PRE_AXIS_SAVED_VIEW: SessionsSavedView = {
  id: "pre-axis",
  name: PRE_AXIS_VIEW_NAME,
  scope: TableSavedViewScope.Personal,
  value: BASE_VIEW,
};

const STAGE_SAVED_VIEW: SessionsSavedView = {
  id: "stage",
  name: STAGE_VIEW_NAME,
  scope: TableSavedViewScope.Personal,
  value: { ...BASE_VIEW, customFieldFilters: STAGE_BUILD_FILTERS },
};

function SavedViewHost({
  customFields = CUSTOM_FIELDS,
  initialView,
  initialViews,
}: {
  customFields?: SessionsCustomFieldsController;
  initialView: SessionsListViewState;
  initialViews: readonly SessionsSavedView[];
}) {
  const [view, setView] = useState(initialView);
  const [views, setViews] = useState(initialViews);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const savedViews: SessionsSavedViewsController = {
    activeViewId,
    onApply: setActiveViewId,
    onSave: (name, value) => {
      setViews((current) => [
        ...current,
        { id: name, name, scope: TableSavedViewScope.Personal, value },
      ]);
      setActiveViewId(name);
    },
    views,
  };
  return (
    <SessionsListSurfaceV2
      controlledView={{ onChange: setView, value: view }}
      customFields={customFields}
      pageSize={10}
      rows={ROWS}
      savedViews={savedViews}
      usage={undefined}
    />
  );
}

/**
 * Radix opens on `pointerdown`, not `click`. The shared toolbar mounts its wide
 * and narrow clusters side by side and CSS hides one, so the trigger is read
 * from the wide cluster jsdom cannot hide.
 */
function openViewsMenu(triggerName: string) {
  fireEvent.pointerDown(
    expandedToolbar().getByRole("button", { name: triggerName }),
    {
      button: 0,
      ctrlKey: false,
    }
  );
}

function applySavedView(triggerName: string, viewName: string) {
  openViewsMenu(triggerName);
  fireEvent.click(screen.getByRole("menuitem", { name: viewName }));
}

function renderedRowNames(): string[] {
  return [FILTERED_IN_ROW_NAME, FILTERED_OUT_ROW_NAME].filter(
    (name) => screen.queryByText(name) !== null
  );
}

const NARROWED_TO_STAGE_BUILD = [FILTERED_IN_ROW_NAME];
const EVERY_ROW = [FILTERED_IN_ROW_NAME, FILTERED_OUT_ROW_NAME];

let restoreContainerWidth: (() => void) | null = null;

const CASE_TIMEOUT_MS = 20_000;

beforeEach(() => {
  restoreContainerWidth = stubContainerWidthPx(1440);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(SESSION_FIXTURE_NOW_MS);
});

afterEach(() => {
  vi.useRealTimers();
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("SessionsListSurfaceV2 saved views and custom-field filters", () => {
  it(
    "stops narrowing by a filter the applied view does not represent",
    () => {
      render(
        <SavedViewHost
          initialView={{
            ...BASE_VIEW,
            customFieldFilters: STAGE_BUILD_FILTERS,
          }}
          initialViews={[PRE_AXIS_SAVED_VIEW]}
        />
      );

      expect(renderedRowNames()).toEqual(NARROWED_TO_STAGE_BUILD);

      applySavedView(VIEWS_TRIGGER_NAME, PRE_AXIS_VIEW_NAME);

      expect(renderedRowNames()).toEqual(EVERY_ROW);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "restores the custom-field filter a saved view carries",
    () => {
      render(
        <SavedViewHost
          initialView={BASE_VIEW}
          initialViews={[STAGE_SAVED_VIEW]}
        />
      );

      expect(renderedRowNames()).toEqual(EVERY_ROW);

      applySavedView(VIEWS_TRIGGER_NAME, STAGE_VIEW_NAME);

      expect(renderedRowNames()).toEqual(NARROWED_TO_STAGE_BUILD);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "ignores a saved filter whose custom field no longer exists",
    () => {
      render(
        <SavedViewHost
          customFields={{ fields: [], valuesBySessionId: new Map() }}
          initialView={BASE_VIEW}
          initialViews={[STAGE_SAVED_VIEW]}
        />
      );

      applySavedView(VIEWS_TRIGGER_NAME, STAGE_VIEW_NAME);

      expect(renderedRowNames()).toEqual(EVERY_ROW);
      expect(screen.queryByRole("button", { name: "Clear all" })).toBeNull();
    },
    CASE_TIMEOUT_MS
  );

  it(
    "clears an active custom-field filter through Clear all",
    () => {
      render(
        <SavedViewHost
          initialView={{
            ...BASE_VIEW,
            customFieldFilters: STAGE_BUILD_FILTERS,
          }}
          initialViews={[]}
        />
      );

      expect(renderedRowNames()).toEqual(NARROWED_TO_STAGE_BUILD);

      fireEvent.click(screen.getByRole("button", { name: "Clear all" }));

      expect(renderedRowNames()).toEqual(EVERY_ROW);
    },
    CASE_TIMEOUT_MS
  );

  it(
    "saves the live custom-field filter into a new view and reapplies it",
    () => {
      render(
        <SavedViewHost
          initialView={{
            ...BASE_VIEW,
            customFieldFilters: STAGE_BUILD_FILTERS,
          }}
          initialViews={[PRE_AXIS_SAVED_VIEW]}
        />
      );

      openViewsMenu(VIEWS_TRIGGER_NAME);
      fireEvent.click(screen.getByRole("menuitem", { name: SAVE_ITEM_NAME }));
      fireEvent.change(screen.getByRole("textbox", { name: NAME_INPUT_NAME }), {
        target: { value: ROUND_TRIP_VIEW_NAME },
      });
      fireEvent.click(screen.getByRole("button", { name: SAVE_BUTTON_NAME }));

      expect(renderedRowNames()).toEqual(NARROWED_TO_STAGE_BUILD);

      applySavedView(ROUND_TRIP_VIEW_NAME, PRE_AXIS_VIEW_NAME);
      expect(renderedRowNames()).toEqual(EVERY_ROW);

      applySavedView(PRE_AXIS_VIEW_NAME, ROUND_TRIP_VIEW_NAME);
      expect(renderedRowNames()).toEqual(NARROWED_TO_STAGE_BUILD);
    },
    CASE_TIMEOUT_MS
  );
});

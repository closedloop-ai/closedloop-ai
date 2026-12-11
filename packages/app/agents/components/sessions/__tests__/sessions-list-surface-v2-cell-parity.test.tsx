import { BranchProvenance } from "@repo/api/src/types/branch";
import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactTagAvailability, TagColor } from "@repo/api/src/types/tag";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { stubResponsiveNarrowViewport } from "@repo/app/test/mocks/responsive-narrow-viewport";
import { pinSessionFixtureClock } from "@repo/app/test/mocks/session-fixture-clock";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_STATUS_SYNC_BADGE_TEST_ID,
  SessionSyncPresentation,
} from "../../../lib/session-sync-presentation";
import {
  SESSIONS_AUTONOMY_COLUMN_ID,
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "../../../lib/sessions-table-columns";
import { SESSION_HARNESS_CHIP_TEST_ID } from "../session-cell-chips";
import { SessionsTable } from "../session-detail-table";
import {
  createSessionCustomFieldFixture,
  createSessionTableRowFixture,
} from "../session-list-fixtures";
import { renderSessionTagsCell } from "../session-tags-cell";
import { sortRows } from "../sessions-list-surface-rows";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const NATURAL_LAYOUT_CONTAINER_PX = 4000;

const TWO_SURFACE_MOUNT_TIMEOUT_MS = 20_000;

const ROWS: SessionTableRow[] = [
  createSessionTableRowFixture({
    harness: "codex",
    id: "ses-active-codex",
    name: "Active Codex session",
    provenance: BranchProvenance.Agent,
    status: SESSION_STATUS.ACTIVE,

    syncPresentation: SessionSyncPresentation.Syncing,
    tagAvailability: ArtifactTagAvailability.Available,
    tags: [{ color: TagColor.Blue, id: "tag-1", name: "compact-tag-active" }],
  }),
  createSessionTableRowFixture({
    harness: "claude",
    id: "ses-error-claude",
    name: "Failed Claude session",
    status: SESSION_STATUS.ERROR,
    tagAvailability: ArtifactTagAvailability.Available,
    tags: [{ color: TagColor.Red, id: "tag-2", name: "compact-tag-failed" }],
  }),
  createSessionTableRowFixture({
    harness: "",
    id: "ses-blank-harness",
    name: "Inactive default-harness session",
    status: SESSION_STATUS.INACTIVE,
    tagAvailability: ArtifactTagAvailability.Available,
    tags: [
      { color: TagColor.Amber, id: "tag-3", name: "compact-tag-inactive" },
    ],
  }),
];

const REVIEW_SIGNAL_FIELD = createSessionCustomFieldFixture({
  fieldType: CustomFieldType.Text,
  id: "review-signal",
  name: "Review signal",
});
const REVIEW_SIGNAL_VALUES = ["ready", "blocked", "waiting"];
const REVIEW_SIGNAL_VALUES_BY_SESSION_ID = new Map(
  ROWS.map((row, index) => [
    row.id,
    [reviewSignalValue(row.id, REVIEW_SIGNAL_VALUES[index] ?? "missing")],
  ])
);

const EXPECTED_STATUS_WORDS = [
  "In progress · Running",
  "Canceled · Failed",
  "Done · Completed",
];
const EXPECTED_HARNESS_WORDS = ["Codex", "Claude", "Claude"];

function renderName(row: SessionTableRow, className: string) {
  return (
    <a className={className} href={`/sessions/${row.id}`}>
      {row.name}
    </a>
  );
}

function columnCells(container: HTMLElement, columnId: string): HTMLElement[] {
  return [
    ...container.querySelectorAll<HTMLElement>(
      `[data-column-id="${columnId}"]`
    ),
  ].filter((element) => element.getAttribute("role") !== "columnheader");
}

function columnText(container: HTMLElement, columnId: string): string[] {
  return columnCells(container, columnId).map(visibleCellText);
}

function visibleCellText(element: HTMLElement): string {
  const clone = element.cloneNode(true) as HTMLElement;
  for (const tooltip of clone.querySelectorAll(
    '[data-testid="tooltip-content"]'
  )) {
    tooltip.remove();
  }
  return clone.textContent?.trim() ?? "";
}

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

pinSessionFixtureClock();

describe("SessionsListSurfaceV2 cell parity", () => {
  it(
    "renders Status and Harness the way the shipped Sessions table does",
    () => {
      restoreContainerWidth = stubContainerWidthPx(NATURAL_LAYOUT_CONTAINER_PX);

      const surface = render(
        <SessionsListSurfaceV2 rows={ROWS} usage={undefined} />
      );
      const table = render(
        <SessionsTable items={ROWS} mode="expanded" renderName={renderName} />
      );

      const surfaceStatuses = columnText(
        surface.container,
        SESSIONS_STATUS_COLUMN_ID
      );
      const surfaceHarnesses = columnText(
        surface.container,
        SESSIONS_HARNESS_COLUMN_ID
      );

      expect(surfaceStatuses).toEqual(EXPECTED_STATUS_WORDS);
      expect(surfaceHarnesses).toEqual(EXPECTED_HARNESS_WORDS);

      expect(surfaceStatuses).toEqual(
        columnText(table.container, SESSIONS_STATUS_COLUMN_ID)
      );
      expect(surfaceHarnesses).toEqual(
        columnText(table.container, SESSIONS_HARNESS_COLUMN_ID)
      );

      const syncBadgeIds = (container: HTMLElement) =>
        columnCells(container, SESSIONS_STATUS_COLUMN_ID).map(
          (cell) =>
            cell.querySelector(
              `[data-testid="${SESSION_STATUS_SYNC_BADGE_TEST_ID}"]`
            ) !== null
        );
      expect(syncBadgeIds(surface.container)).toEqual([true, false, false]);
      expect(syncBadgeIds(surface.container)).toEqual(
        syncBadgeIds(table.container)
      );

      expect(
        columnCells(surface.container, SESSIONS_HARNESS_COLUMN_ID).map(
          (cell) =>
            cell.querySelector(
              `[data-testid="${SESSION_HARNESS_CHIP_TEST_ID}"]`
            ) !== null
        )
      ).toEqual([true, true, true]);
    },
    TWO_SURFACE_MOUNT_TIMEOUT_MS
  );

  it("keeps the production Sessions caller mutually exclusive with rollout grid", () => {
    restoreContainerWidth = stubResponsiveNarrowViewport(true).restore;
    const favoriteChange = vi.fn();
    const selectedIds = new Set([ROWS[1].id]);
    const navigation = createMemoryNavigation({ orgSlug: "test-org" });

    const { container } = render(
      <NavigationProvider adapter={navigation.adapter}>
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
        >
          <SessionsListSurfaceV2
            controlledView={{
              onChange: vi.fn(),
              value: {
                dateRange: DEFAULT_DATE_RANGE,
                facets: DEFAULT_SESSION_FACET_FILTERS,
                grouping: EMPTY_TABLE_GROUPING,
                page: 0,
                scopeUserId: null,
                sortBy: null,
                sortDir: "asc",

                // with every data column hidden.
                visibleColumnIds: new Set(),
              },
            }}
            customFields={{
              fields: [REVIEW_SIGNAL_FIELD],
              valuesBySessionId: REVIEW_SIGNAL_VALUES_BY_SESSION_ID,
            }}
            favorites={{
              favoriteIds: new Set([ROWS[0].id]),
              onChange: favoriteChange,
            }}
            getSessionHref={(row) => `/sessions/${row.id}`}
            mode="compact"
            renderTags={renderSessionTagsCell}
            rows={ROWS}
            selection={{ onChange: vi.fn(), selectedIds }}
            usage={undefined}
          />
        </FeatureFlagAdapterProvider>
      </NavigationProvider>
    );

    const grid = container.querySelector<HTMLElement>('[role="grid"]');
    const cards = [
      ...container.querySelectorAll<HTMLElement>(
        '[data-grid-card-id] > [data-slot="card"]'
      ),
    ];
    const cardFields = container.querySelectorAll("dl");

    expect(cards).toHaveLength(0);
    expect(cardFields).toHaveLength(0);
    expect(grid).not.toBeNull();
    expect(grid).toHaveClass("min-w-0");
    expect(grid).toHaveAttribute("aria-colcount", "1");
    const headers = container.querySelectorAll('[role="columnheader"]');
    expect(headers).toHaveLength(1);
    expect(headers[0]).toHaveTextContent("Name");

    expect(container).not.toHaveTextContent("compact-tag-active");
    expect(container).not.toHaveTextContent("compact-tag-failed");
    expect(container).not.toHaveTextContent("compact-tag-inactive");
    for (const row of ROWS) {
      expect(
        container.querySelector(`[data-grid-row-id="${row.id}"]`)
      ).not.toBeNull();
    }
  });

  it("[DT-05] keeps every configured grid column above the breakpoint", () => {
    restoreContainerWidth = stubContainerWidthPx(NATURAL_LAYOUT_CONTAINER_PX);

    const { container } = render(
      <SessionsListSurfaceV2 rows={ROWS} usage={undefined} />
    );

    const grid = container.querySelector<HTMLElement>('[role="grid"]');
    expect(grid).not.toBeNull();
    expect(grid).toHaveClass("min-w-fit");
    expect(
      container.querySelectorAll('[role="columnheader"]').length
    ).toBeGreaterThan(1);
  });
});

function reviewSignalValue(
  entityId: string,
  displayValue: string
): CustomFieldValueDetail {
  return {
    customFieldId: REVIEW_SIGNAL_FIELD.id,
    dateValue: null,
    displayValue,
    entityId,
    enumValue: null,
    fieldType: CustomFieldType.Text,
    id: `${REVIEW_SIGNAL_FIELD.id}-${entityId}`,
    multiEnumValues: [],
    name: REVIEW_SIGNAL_FIELD.name,
    numberValue: null,
    peopleValues: [],
    referenceValues: [],
    showInTable: true,
    textValue: displayValue,
  };
}

describe("sortRows autonomy ordering", () => {
  const SCORED_ROWS: SessionTableRow[] = [
    createSessionTableRowFixture({ autonomy: 9, id: "ses-9" }),
    createSessionTableRowFixture({ autonomy: 100, id: "ses-100" }),
    createSessionTableRowFixture({ autonomy: 0, id: "ses-0" }),
    createSessionTableRowFixture({ autonomy: null, id: "ses-unscored" }),
  ];

  const idsOf = (rows: readonly SessionTableRow[]) => rows.map((row) => row.id);

  it("orders by the score, not by its stringified label", () => {
    expect(
      idsOf(sortRows(SCORED_ROWS, SESSIONS_AUTONOMY_COLUMN_ID, "asc"))
    ).toEqual(["ses-0", "ses-9", "ses-100", "ses-unscored"]);
  });

  it("reverses the scores but keeps the unscored row last", () => {
    expect(
      idsOf(sortRows(SCORED_ROWS, SESSIONS_AUTONOMY_COLUMN_ID, "desc"))
    ).toEqual(["ses-100", "ses-9", "ses-0", "ses-unscored"]);
  });
});

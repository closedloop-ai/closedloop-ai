import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { ARTIFACT_STATUS_DISPLAY_LABELS } from "@repo/api/src/types/artifact-status-display";
import {
  SESSION_STATUS,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import {
  ArtifactTagAvailability,
  TagColor,
  type TagSummary,
} from "@repo/api/src/types/tag";
import { SESSION_COST_CELL_TEST_ID } from "@repo/app/agents/components/sessions/session-cost-cell";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SESSIONS_HISTORY_LIST_TEST_ID } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import {
  SESSIONS_COST_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
  SESSIONS_TAGS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import type { BothHostRenderContract } from "@repo/app/shared/testing/both-host-render-contract";
import { foundOrAbsent } from "@repo/app/shared/testing/both-host-render-contract";
import { GRID_EMPTY_VALUE_GLYPH } from "@repo/design-system/components/ui/grid-table-card";
import { isGridChromeRowId } from "@repo/design-system/lib/grid-table-v2-chrome-rows";
import { screen, waitFor } from "@testing-library/react";

export const DURATION_COLUMN_ID = "duration";

const STALE_START_MS = Date.now() - 3 * 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export type StateMatrixExpectation = {
  readonly costByRow?: Readonly<Record<string, string>>;

  readonly durationByRow?: Readonly<Record<string, string>>;

  readonly editableTagRows?: readonly string[];

  readonly rowIds?: readonly string[];

  readonly statusByRow?: Readonly<Record<string, string>>;

  readonly readOnlyTagRows?: readonly string[];

  readonly unknownTagRows?: readonly string[];

  readonly tagsVisible?: boolean;

  readonly narrowList?: boolean;
};

export type StateMatrixFixture = {
  readonly enabledFlags: readonly string[];
  readonly expected: StateMatrixExpectation;
  readonly items: readonly AgentSessionListItem[];
  readonly narrow?: boolean;

  readonly visibleColumns: readonly string[];
};

const NARROW_FLAGS: string[] = [];
const WIDE_COLUMNS = [SESSIONS_STATUS_COLUMN_ID, SESSIONS_COST_COLUMN_ID];

const TAG: TagSummary = {
  color: TagColor.Blue,
  id: "tag-1",
  name: "matrix-tag",
};

function session(
  id: string,
  overrides: Record<string, unknown> = {}
): AgentSessionListItem {
  const at = new Date(Date.now() - 60 * MINUTE_MS);
  return createAgentSessionListItemFixture({
    endedAt: at,
    id,
    lastActivityAt: at,
    name: `agent/${id}`,
    startedAt: new Date(at.getTime() - 30 * MINUTE_MS),
    status: SESSION_STATUS.INACTIVE,
    updatedAt: at,
    ...overrides,
  });
}

function taggedSession(
  id: string,
  permissions: { canApply: boolean; canRemove: boolean } | undefined
): AgentSessionListItem {
  return session(id, {
    tagAvailability: ArtifactTagAvailability.Available,
    tagPermissions: permissions,
    tags: [TAG],
  });
}

function rowName(item: AgentSessionListItem): string {
  return item.name ?? "";
}

const STATUS_ITEMS = [
  session("ses-status-bogus", { status: "not-a-session-status" }),
  session("ses-status-retired", { status: "completed" }),
  session("ses-status-waiting", { status: "waiting" }),
  session("ses-status-inactive", { status: SESSION_STATUS.INACTIVE }),
  session("ses-status-error", { status: SESSION_STATUS.ERROR }),
];

const ENRICHED = taggedSession("ses-enriched", {
  canApply: true,
  canRemove: true,
});
const UNENRICHED = session("ses-unenriched", {
  cacheReadTokens: null,
  cacheWriteTokens: null,
  estimatedCost: null,
  inputTokens: null,
  outputTokens: null,
  tagAvailability: undefined,
  tagPermissions: undefined,
  tags: undefined,
});

const STALE_INACTIVE = session("ses-stale-inactive", {
  endedAt: new Date(STALE_START_MS + 90 * MINUTE_MS),
  lastActivityAt: new Date(STALE_START_MS + 90 * MINUTE_MS),
  startedAt: new Date(STALE_START_MS),
  status: SESSION_STATUS.INACTIVE,
  updatedAt: new Date(STALE_START_MS + 90 * MINUTE_MS),
});
const STALE_ERROR = session("ses-stale-error", {
  endedAt: new Date(STALE_START_MS + 45 * MINUTE_MS),
  lastActivityAt: new Date(STALE_START_MS + 45 * MINUTE_MS),
  startedAt: new Date(STALE_START_MS),
  status: SESSION_STATUS.ERROR,
  updatedAt: new Date(STALE_START_MS + 45 * MINUTE_MS),
});

const GRANTED = taggedSession("ses-perm-granted", {
  canApply: true,
  canRemove: true,
});
const DENIED = taggedSession("ses-perm-denied", {
  canApply: false,
  canRemove: false,
});
const NOT_REPORTED = taggedSession("ses-perm-unreported", undefined);

const FLAG_ITEMS = [
  taggedSession("ses-flag-one", { canApply: true, canRemove: true }),
  taggedSession("ses-flag-two", { canApply: true, canRemove: true }),
];

function ids(items: readonly AgentSessionListItem[]): string[] {
  return items.map((item) => item.id);
}

export const SESSIONS_STATE_MATRIX_CASES: readonly {
  readonly fixture: StateMatrixFixture;
  readonly name: string;
}[] = [
  {
    name: "unknown and legacy status spellings fold to the active state, in the fixture's order",
    fixture: {
      enabledFlags: [],
      expected: {
        rowIds: ids(STATUS_ITEMS),
        statusByRow: {
          "ses-status-bogus": sessionStatusCellText(SESSION_STATUS.ACTIVE),
          "ses-status-error": sessionStatusCellText(SESSION_STATUS.ERROR),
          "ses-status-inactive": sessionStatusCellText(SESSION_STATUS.INACTIVE),
          "ses-status-retired": sessionStatusCellText(SESSION_STATUS.ACTIVE),
          "ses-status-waiting": sessionStatusCellText(SESSION_STATUS.ACTIVE),
        },
      },
      items: STATUS_ITEMS,
      visibleColumns: WIDE_COLUMNS,
    },
  },
  {
    name: "unloaded cost and tags render the shared unknown glyph, never a zero",
    fixture: {
      enabledFlags: [],
      expected: {
        costByRow: {
          "ses-enriched": "$4.25",
          "ses-unenriched": GRID_EMPTY_VALUE_GLYPH,
        },
        rowIds: ["ses-enriched", "ses-unenriched"],
        unknownTagRows: ["ses-unenriched"],
        editableTagRows: ["ses-enriched"],
      },
      items: [ENRICHED, UNENRICHED],
      visibleColumns: [...WIDE_COLUMNS, SESSIONS_TAGS_COLUMN_ID],
    },
  },
  {
    name: "finished sessions with old activity keep a duration bounded by their own end",
    fixture: {
      enabledFlags: [],
      expected: {
        durationByRow: {
          "ses-stale-error": "45m 0s",
          "ses-stale-inactive": "1h 30m",
        },
        rowIds: ["ses-stale-inactive", "ses-stale-error"],
        statusByRow: {
          "ses-stale-error": sessionStatusCellText(SESSION_STATUS.ERROR),
          "ses-stale-inactive": sessionStatusCellText(SESSION_STATUS.INACTIVE),
        },
      },
      items: [STALE_INACTIVE, STALE_ERROR],
      visibleColumns: [...WIDE_COLUMNS, DURATION_COLUMN_ID],
    },
  },
  {
    name: "offers the tags editor only on rows whose permissions grant it",
    fixture: {
      enabledFlags: [],
      expected: {
        editableTagRows: ["ses-perm-granted"],
        readOnlyTagRows: ["ses-perm-denied", "ses-perm-unreported"],
        rowIds: ["ses-perm-granted", "ses-perm-denied", "ses-perm-unreported"],
        tagsVisible: true,
      },
      items: [GRANTED, DENIED, NOT_REPORTED],
      visibleColumns: [SESSIONS_STATUS_COLUMN_ID, SESSIONS_TAGS_COLUMN_ID],
    },
  },
  {
    name: "narrow viewport renders the one-column list with the same rows",
    fixture: {
      enabledFlags: NARROW_FLAGS,
      expected: {
        narrowList: true,
        rowIds: ids(STATUS_ITEMS),
      },
      items: STATUS_ITEMS,
      narrow: true,

      visibleColumns: [],
    },
  },
  {
    name: "shows the Tags column",
    fixture: {
      enabledFlags: [],
      expected: {
        editableTagRows: ids(FLAG_ITEMS),
        rowIds: ids(FLAG_ITEMS),
        tagsVisible: true,
      },
      items: FLAG_ITEMS,
      visibleColumns: [SESSIONS_STATUS_COLUMN_ID, SESSIONS_TAGS_COLUMN_ID],
    },
  },
  {
    name: "narrow rows show no tags",
    fixture: {
      enabledFlags: NARROW_FLAGS,
      expected: {
        narrowList: true,
        rowIds: ids(FLAG_ITEMS),
        tagsVisible: false,
      },
      items: FLAG_ITEMS,
      narrow: true,

      visibleColumns: [],
    },
  },
];

const TAG_NAME = TAG.name;
const GRID_ROW_SELECTOR = "[data-grid-row-id]";

function renderedRowIds(list: HTMLElement): string[] {
  return [...list.querySelectorAll(GRID_ROW_SELECTOR)]
    .map((row) => row.getAttribute("data-grid-row-id") ?? "")
    .filter((id) => !isGridChromeRowId(id));
}

function rowFor(list: HTMLElement, id: string): Element | null {
  return list.querySelector(`[data-grid-row-id="${id}"]`);
}

function cellFor(row: Element, columnId: string): Element | null {
  return row.querySelector(`[data-column-id="${columnId}"]`);
}

export function editTagsName(item: AgentSessionListItem): string {
  return `Edit tags for ${rowName(item)}`;
}

export function favoriteControlName(item: AgentSessionListItem): string {
  return `Add ${rowName(item)} to favorites`;
}

export const WRITABLE_TAGGED_FIXTURE: StateMatrixFixture = {
  enabledFlags: [],
  expected: {},
  items: [GRANTED],
  visibleColumns: [SESSIONS_STATUS_COLUMN_ID, SESSIONS_TAGS_COLUMN_ID],
};

function itemFor(
  fixture: StateMatrixFixture,
  id: string
): AgentSessionListItem | undefined {
  return fixture.items.find((item) => item.id === id);
}

function statusProblem(
  list: HTMLElement,
  expected: Readonly<Record<string, string>>
): string | undefined {
  for (const [id, label] of Object.entries(expected)) {
    const row = rowFor(list, id);
    const cell = row ? cellFor(row, SESSIONS_STATUS_COLUMN_ID) : null;
    if (cell?.textContent !== label) {
      return `row ${id} states status "${cell?.textContent ?? "(no cell)"}", expected "${label}"`;
    }
  }
  return undefined;
}

function costProblem(
  list: HTMLElement,
  expected: Readonly<Record<string, string>>
): string | undefined {
  for (const [id, text] of Object.entries(expected)) {
    const row = rowFor(list, id);
    const cell = row?.querySelector(
      `[data-testid="${SESSION_COST_CELL_TEST_ID}"]`
    );
    if (cell?.textContent !== text) {
      return `row ${id} states cost "${cell?.textContent ?? "(no cell)"}", expected "${text}"`;
    }
  }
  return undefined;
}

function durationProblem(
  list: HTMLElement,
  expected: Readonly<Record<string, string>>
): string | undefined {
  for (const [id, text] of Object.entries(expected)) {
    const row = rowFor(list, id);
    const cell = row ? cellFor(row, DURATION_COLUMN_ID) : null;
    if (cell?.textContent !== text) {
      return `row ${id} states duration "${cell?.textContent ?? "(no cell)"}", expected "${text}"`;
    }
  }
  return undefined;
}

function unknownTagsProblem(
  list: HTMLElement,
  rowIdsExpected: readonly string[]
): string | undefined {
  for (const id of rowIdsExpected) {
    const row = rowFor(list, id);
    const cell = row ? cellFor(row, SESSIONS_TAGS_COLUMN_ID) : null;
    if (cell?.textContent !== GRID_EMPTY_VALUE_GLYPH) {
      return `row ${id} states tags "${cell?.textContent ?? "(no cell)"}", expected the shared unknown glyph`;
    }
  }
  return undefined;
}

function tagsColumnProblem(
  list: HTMLElement,
  fixture: StateMatrixFixture,
  visible: boolean
): string | undefined {
  const narrow = fixture.narrow === true;

  const columnPresent =
    list.querySelector(`[data-column-id="${SESSIONS_TAGS_COLUMN_ID}"]`) !==
    null;
  const chipPresent = list.textContent?.includes(TAG_NAME) === true;
  if (!narrow && columnPresent !== visible) {
    return visible
      ? "the Tags column is absent"
      : "the Tags column is on screen with the flag off";
  }
  if (chipPresent !== visible) {
    return visible
      ? "no row shows its tags"
      : "a row shows tags with the flag off";
  }
  return undefined;
}

function tagEditorProblem(
  list: HTMLElement,
  fixture: StateMatrixFixture,
  expected: StateMatrixExpectation
): string | undefined {
  for (const id of expected.editableTagRows ?? []) {
    const item = itemFor(fixture, id);
    if (!item) {
      return `fixture has no row ${id}`;
    }
    if (!screen.queryByRole("button", { name: editTagsName(item) })) {
      return `no tags editor is offered on ${id}`;
    }
  }
  for (const id of expected.readOnlyTagRows ?? []) {
    const item = itemFor(fixture, id);
    if (!item) {
      return `fixture has no row ${id}`;
    }
    if (screen.queryByRole("button", { name: editTagsName(item) })) {
      return `a tags editor is offered on ${id}, whose permissions do not grant it`;
    }

    const row = list.querySelector(`[data-grid-row-id="${id}"]`);
    if (row?.textContent?.includes(TAG_NAME) !== true) {
      return `${id} shows no tags, so its missing editor says nothing about permissions`;
    }
  }

  if (expected.tagsVisible === false) {
    for (const item of fixture.items) {
      if (screen.queryByRole("button", { name: editTagsName(item) })) {
        return `a tags editor is offered on ${item.id} with the flag off`;
      }
    }
  }
  return undefined;
}

function structureProblem(
  list: HTMLElement,
  fixture: StateMatrixFixture
): string | undefined {
  const { expected } = fixture;
  const rowIdsRendered = renderedRowIds(list);
  if (
    expected.rowIds &&
    rowIdsRendered.join("|") !== expected.rowIds.join("|")
  ) {
    return `rows rendered [${rowIdsRendered.join(", ")}], expected [${expected.rowIds.join(", ")}]`;
  }
  if (expected.narrowList !== undefined) {
    const hasColumnCells = [...list.querySelectorAll(GRID_ROW_SELECTOR)]
      .filter(
        (row) => !isGridChromeRowId(row.getAttribute("data-grid-row-id") ?? "")
      )
      .some((row) => row.querySelector("[data-column-id]") !== null);
    if (hasColumnCells === expected.narrowList) {
      return expected.narrowList
        ? "the list kept per-column cells at a narrow width"
        : "the list is not the column grid";
    }
  }
  return undefined;
}

export async function renderedStateProblem(
  fixture: StateMatrixFixture
): Promise<string | undefined> {
  const { expected } = fixture;
  const list = await foundOrAbsent(() =>
    screen.findByTestId(SESSIONS_HISTORY_LIST_TEST_ID)
  );
  if (!list) {
    return "the shared SessionsListSurfaceV2 list region is absent";
  }
  const wanted = expected.rowIds?.length ?? 0;
  await waitFor(() => {
    if (renderedRowIds(list).length !== wanted) {
      throw new Error("rows still settling");
    }
  }).catch(() => undefined);

  const structure = structureProblem(list, fixture);
  if (structure) {
    return structure;
  }
  const cellProblem =
    (expected.durationByRow && durationProblem(list, expected.durationByRow)) ||
    (expected.statusByRow && statusProblem(list, expected.statusByRow)) ||
    (expected.costByRow && costProblem(list, expected.costByRow)) ||
    (expected.unknownTagRows &&
      unknownTagsProblem(list, expected.unknownTagRows));
  if (cellProblem) {
    return cellProblem;
  }
  if (expected.tagsVisible !== undefined) {
    const column = tagsColumnProblem(list, fixture, expected.tagsVisible);
    if (column) {
      return column;
    }
  }
  return tagEditorProblem(list, fixture, expected);
}

export const SESSIONS_STATE_MATRIX_CONTRACT: BothHostRenderContract<StateMatrixFixture> =
  {
    surface: "Sessions list surface v2 state matrix",
    cases: SESSIONS_STATE_MATRIX_CASES.map(({ fixture, name }) => ({
      fixture,
      name,
      renderProblem: renderedStateProblem,
    })),
  };

function sessionStatusCellText(status: SessionStatus): string {
  const facet = sessionStatusView("status-cell", status);
  const root = ARTIFACT_STATUS_DISPLAY_LABELS[facet.normalized.root];
  return facet.normalized.detail
    ? `${root} · ${artifactStatusLabel(facet)}`
    : root;
}

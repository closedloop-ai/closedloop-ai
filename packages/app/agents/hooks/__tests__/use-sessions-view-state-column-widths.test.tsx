import { MAX_CUSTOM_FIELDS_PER_ORG } from "@repo/api/src/types/custom-field";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_SERIALIZED_TABLE_VIEW_LENGTH } from "../../../shared/hooks/persisted-table-view-snapshot";
import { MAX_PRESERVED_COLUMN_IDS_PER_AXIS } from "../../../shared/lib/preserved-column-ids";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { sessionsCustomFieldColumnId } from "../../components/sessions/sessions-list-custom-fields";
import { SessionSortDir } from "../../lib/session-sort-group";
import { useSessionsViewState } from "../use-sessions-view-state";

const PERSIST_KEY = "sessions:test";
const STORAGE_KEY = `sessions:saved-view:${PERSIST_KEY}:u:user_test`;
const STORED_WIDTH_PX = 321;
const CUSTOM_FIELD_COLUMN_ID = customFieldColumnId(0);
const CUSTOM_FIELD_WIDTH_PX = 287;
const SKEW_CAP_PLUS_ONE = MAX_PRESERVED_COLUMN_IDS_PER_AXIS + 1;
const LONG_ID_COUNT = 300;
const LONG_ID_LENGTH = 250;

afterEach(() => {
  localStorage.clear();
});

function seedStoredWidth(): void {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      columnWidths: { cost: STORED_WIDTH_PX },
      hiddenColumns: [],
      sortDir: SessionSortDir.Desc,
      sortKey: null,
    })
  );
}

describe("useSessionsViewState column widths", () => {
  it("hands back the stored width axis", () => {
    seedStoredWidth();

    const { result } = renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: AppCoreStoryProviders,
    });

    expect(result.current.columnWidths.cost).toBe(STORED_WIDTH_PX);
    expect(result.current.setColumnWidth).toBeTypeOf("function");
  });

  it("persists a resize the reader makes", () => {
    const { result } = renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: AppCoreStoryProviders,
    });

    act(() => {
      result.current.setColumnWidth("cost", STORED_WIDTH_PX);
    });

    expect(result.current.columnWidths.cost).toBe(STORED_WIDTH_PX);
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(stored.columnWidths).toEqual({ cost: STORED_WIDTH_PX });
  });

  it("restores a stored custom-field width beside the built-in one (ISS-10356)", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        columnWidths: {
          cost: STORED_WIDTH_PX,
          [CUSTOM_FIELD_COLUMN_ID]: CUSTOM_FIELD_WIDTH_PX,
        },
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );

    const { result } = renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: AppCoreStoryProviders,
    });

    expect(result.current.columnWidths).toEqual({
      cost: STORED_WIDTH_PX,
      [CUSTOM_FIELD_COLUMN_ID]: CUSTOM_FIELD_WIDTH_PX,
    });
  });

  it("persists a custom-field resize into the record (ISS-10356)", () => {
    const { result } = renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: AppCoreStoryProviders,
    });

    act(() => {
      result.current.setColumnWidth(
        CUSTOM_FIELD_COLUMN_ID,
        CUSTOM_FIELD_WIDTH_PX
      );
    });

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(stored.columnWidths).toEqual({
      [CUSTOM_FIELD_COLUMN_ID]: CUSTOM_FIELD_WIDTH_PX,
    });
  });

  it("keeps the 65th custom field's width, past the version-skew carry cap (whitlockk, PR #8117)", () => {
    const { result } = renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: AppCoreStoryProviders,
    });

    act(() => {
      resizeCustomFields(result.current.setColumnWidth, SKEW_CAP_PLUS_ONE);
    });

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(Object.keys(stored.columnWidths)).toHaveLength(SKEW_CAP_PLUS_ONE);
    expect(stored.columnWidths).toHaveProperty(customFieldColumnId(0));
  });

  it("caps live custom-field resizes at the org's custom-field limit, dropping the one resized longest ago (ISS-10356)", () => {
    const { result } = renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: AppCoreStoryProviders,
    });

    act(() => {
      resizeCustomFields(
        result.current.setColumnWidth,
        MAX_CUSTOM_FIELDS_PER_ORG
      );
      result.current.setColumnWidth(customFieldColumnId(0), 250);
      result.current.setColumnWidth(
        customFieldColumnId(MAX_CUSTOM_FIELDS_PER_ORG),
        200
      );
    });

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(Object.keys(stored.columnWidths)).toHaveLength(
      MAX_CUSTOM_FIELDS_PER_ORG
    );
    expect(stored.columnWidths[customFieldColumnId(0)]).toBe(250);
    expect(stored.columnWidths).not.toHaveProperty(customFieldColumnId(1));
  });

  it("persists the reader's next edit past a record of long custom-field ids (tamsinb, PR #8117)", () => {
    const longIdWidths = Object.fromEntries(
      Array.from({ length: LONG_ID_COUNT }, (_, i) => [
        sessionsCustomFieldColumnId(`${i}-${"x".repeat(LONG_ID_LENGTH)}`),
        200,
      ])
    );
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        columnWidths: {
          ...longIdWidths,
          [CUSTOM_FIELD_COLUMN_ID]: CUSTOM_FIELD_WIDTH_PX,
        },
        hiddenColumns: [],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );
    expect(localStorage.getItem(STORAGE_KEY)?.length).toBeGreaterThan(
      MAX_SERIALIZED_TABLE_VIEW_LENGTH
    );
    const { result } = renderHook(() => useSessionsViewState(PERSIST_KEY), {
      wrapper: AppCoreStoryProviders,
    });

    act(() => {
      result.current.setColumnWidth("cost", STORED_WIDTH_PX);
    });

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(stored.columnWidths.cost).toBe(STORED_WIDTH_PX);
    expect(stored.columnWidths[CUSTOM_FIELD_COLUMN_ID]).toBe(
      CUSTOM_FIELD_WIDTH_PX
    );
    expect(result.current.columnWidths).toEqual({
      cost: STORED_WIDTH_PX,
      [CUSTOM_FIELD_COLUMN_ID]: CUSTOM_FIELD_WIDTH_PX,
    });
  });
});

function resizeCustomFields(
  setColumnWidth: (id: string, widthPx: number) => void,
  count: number
): void {
  for (let i = 0; i < count; i++) {
    setColumnWidth(customFieldColumnId(i), 200);
  }
}

function customFieldColumnId(n: number): string {
  return sessionsCustomFieldColumnId(
    `0197f3c2-0000-7000-8000-${String(n).padStart(12, "0")}`
  );
}

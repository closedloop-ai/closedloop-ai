import { describe, expect, it } from "vitest";
import {
  GRID_PREFERENCE_CONTRACT_VERSION,
  GridPreferenceGridKey,
  GridPreferenceKind,
  GridPreferenceScopeKey,
} from "./grid-preferences.ts";
import {
  gridPreferenceSchema,
  gridPreferenceUpsertRequestEnvelopeSchema,
} from "./grid-preferences-schema.ts";

const STORED_BRANCHES_VIEW = {
  columns: ["owner", "status"],
  filters: { search: "deploy", statuses: ["open"] },
  pageSize: 50,
  sortDir: "desc",
  sortKey: "lastActivity",
};
const STORED_SESSIONS_VIEW = {
  search: "deploy",
  sortDir: "asc",
  sortKey: "cost",
  visibleColumnIds: ["harness", "cost"],
};

describe("grid preferences carrying a retired search term", () => {
  it.each([
    [GridPreferenceGridKey.Branches, STORED_BRANCHES_VIEW],
    [GridPreferenceGridKey.Sessions, STORED_SESSIONS_VIEW],
  ])(
    "reads a stored %s view with its search field intact",
    (gridKey, value) => {
      const stored = {
        contractVersion: GRID_PREFERENCE_CONTRACT_VERSION,
        createdAt: "2026-10-01T00:00:00.000Z",
        gridKey,
        preferenceKind: GridPreferenceKind.ViewState,
        revision: 3,
        scopeKey: GridPreferenceScopeKey.Default,
        updatedAt: "2026-10-02T00:00:00.000Z",
        value,
      };
      expect(gridPreferenceSchema.parse(stored)).toEqual(stored);
    }
  );

  it.each([
    [GridPreferenceGridKey.Branches, STORED_BRANCHES_VIEW],
    [GridPreferenceGridKey.Sessions, STORED_SESSIONS_VIEW],
  ])(
    "accepts an older client's %s write that still sends search",
    (gridKey, value) => {
      const request = {
        gridKey,
        preferenceKind: GridPreferenceKind.ViewState,
        scopeKey: GridPreferenceScopeKey.Default,
        value,
      };
      expect(gridPreferenceUpsertRequestEnvelopeSchema.parse(request)).toEqual(
        request
      );
    }
  );
});

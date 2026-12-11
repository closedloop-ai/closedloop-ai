import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { describe, expect, it } from "vitest";
import { resolveSessionsFiltersActive } from "../sessions-list-surface-model";

const INACTIVE = {
  customWindowActive: false,
  dateRange: DEFAULT_DATE_RANGE,
  facets: DEFAULT_SESSION_FACET_FILTERS,
  scopeUserId: null,
  search: "",
};

describe("resolveSessionsFiltersActive custom window (ISS-9107)", () => {
  it.each([true, false])(
    "counts an explicit window with every other axis inactive (isServerDriven=%s)",
    (isServerDriven) => {
      expect(
        resolveSessionsFiltersActive({
          ...INACTIVE,
          customWindowActive: true,
          isServerDriven,
        })
      ).toBe(true);
    }
  );

  it.each([true, false])(
    "reports nothing active when no window and no other narrower (isServerDriven=%s)",
    (isServerDriven) => {
      expect(
        resolveSessionsFiltersActive({ ...INACTIVE, isServerDriven })
      ).toBe(false);
    }
  );
});

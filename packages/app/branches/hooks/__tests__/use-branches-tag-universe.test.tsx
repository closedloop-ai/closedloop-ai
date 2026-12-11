import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  rosterCoverage,
  rosterMember,
} from "../../../shared/remembered-view/facet-list-field";
import { RememberedUniverseStatus } from "../../../shared/remembered-view/remembered-view-field";
import {
  type BranchFilters,
  DEFAULT_BRANCH_FILTERS,
} from "../../lib/branch-row";
import { useBranchesTagUniverse } from "../use-branches-tag-universe";

const TAGS = vi.hoisted(() => ({
  data: undefined as { id: string }[] | undefined,
  enabled: [] as (boolean | undefined)[],
}));

vi.mock("../../../tags/hooks/use-tags", () => ({
  useTags: (options?: { enabled?: boolean }) => {
    TAGS.enabled.push(options?.enabled);
    return { data: options?.enabled ? TAGS.data : undefined };
  },
}));

const TAGGED = {
  store: {
    stored: { filters: { ...DEFAULT_BRANCH_FILTERS, tags: ["tag-kept"] } },
  },
};

describe("useBranchesTagUniverse (PLN-2273 Step 7)", () => {
  afterEach(() => {
    TAGS.data = undefined;
    TAGS.enabled = [];
  });

  it("is pending until the org's tag list loads, then vouches for each tag", () => {
    const { result, rerender } = renderHook(() =>
      useBranchesTagUniverse(TAGGED, true)
    );
    expect(result.current?.filters?.status).toBe(
      RememberedUniverseStatus.Pending
    );

    TAGS.data = [{ id: "tag-kept" }];
    rerender();

    const universe = result.current?.filters;
    expect(universe?.status).toBe(RememberedUniverseStatus.Complete);
    expect([...(universe?.members ?? [])]).toEqual([
      rosterCoverage<BranchFilters>("tags"),
      rosterMember<BranchFilters>("tags", "tag-kept"),
    ]);
  });

  it("reads no tag list when the stored view names no tag, or the source serves none", () => {
    TAGS.data = [{ id: "tag-kept" }];
    const untagged = renderHook(() =>
      useBranchesTagUniverse({ store: { stored: {} } }, true)
    );
    const unsupported = renderHook(() => useBranchesTagUniverse(TAGGED, false));

    expect(untagged.result.current).toBeUndefined();
    expect(unsupported.result.current?.filters?.status).toBe(
      RememberedUniverseStatus.Complete
    );
    expect([...(unsupported.result.current?.filters?.members ?? [])]).toEqual([
      rosterCoverage<BranchFilters>("tags"),
    ]);
    expect(TAGS.enabled.every((enabled) => enabled === false)).toBe(true);
  });
});

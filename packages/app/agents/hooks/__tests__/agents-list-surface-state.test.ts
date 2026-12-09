import { CompleteSurfaceState } from "@repo/app/shared/lib/complete-surface-contract";
import { describe, expect, it } from "vitest";
import {
  isAgentsPaginationVisible,
  selectAgentsListSurfaceState,
} from "../use-agents-list-surface-v2-view-model";

const SETTLED = { isError: false, isLoading: false } as const;

describe("selectAgentsListSurfaceState", () => {
  it("reports an in-flight read as Loading, never as an empty population", () => {
    expect(
      selectAgentsListSurfaceState({
        hasActiveFilters: false,
        isEmpty: true,
        isError: false,
        isLoading: true,
      })
    ).toBe(CompleteSurfaceState.Loading);
  });

  it("reports a rejected read as Error, never as an empty population", () => {
    expect(
      selectAgentsListSurfaceState({
        hasActiveFilters: false,
        isEmpty: true,
        isError: true,
        isLoading: false,
      })
    ).toBe(CompleteSurfaceState.Error);
  });

  it("keeps a rejected read as Error while a retry is in flight", () => {
    expect(
      selectAgentsListSurfaceState({
        hasActiveFilters: false,
        isEmpty: true,
        isError: true,
        isLoading: true,
      })
    ).toBe(CompleteSurfaceState.Error);
  });

  it("reports a populated page as Ready whether or not a filter is narrowing", () => {
    for (const hasActiveFilters of [false, true]) {
      expect(
        selectAgentsListSurfaceState({
          ...SETTLED,
          hasActiveFilters,
          isEmpty: false,
        })
      ).toBe(CompleteSurfaceState.Ready);
    }
  });

  it("splits the settled empty on whether anything is narrowing the scope", () => {
    expect(
      selectAgentsListSurfaceState({
        ...SETTLED,
        hasActiveFilters: true,
        isEmpty: true,
      })
    ).toBe(CompleteSurfaceState.FilteredEmpty);
    expect(
      selectAgentsListSurfaceState({
        ...SETTLED,
        hasActiveFilters: false,
        isEmpty: true,
      })
    ).toBe(CompleteSurfaceState.GenuineEmpty);
  });
});

describe("isAgentsPaginationVisible", () => {
  it("shows the footer for a settled population with rows", () => {
    expect(
      isAgentsPaginationVisible({
        state: CompleteSurfaceState.Ready,
        total: 60,
      })
    ).toBe(true);
  });

  it("hides it over a population that is not being shown, however many rows", () => {
    for (const state of [
      CompleteSurfaceState.Loading,
      CompleteSurfaceState.Error,
      CompleteSurfaceState.FilteredEmpty,
      CompleteSurfaceState.GenuineEmpty,
    ]) {
      expect(isAgentsPaginationVisible({ state, total: 60 })).toBe(false);
    }
  });

  it("shows it on a single page", () => {
    expect(
      isAgentsPaginationVisible({ state: CompleteSurfaceState.Ready, total: 3 })
    ).toBe(true);
  });
});

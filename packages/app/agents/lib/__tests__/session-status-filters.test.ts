import { SESSION_STATUS_FILTER_VALUES } from "@repo/api/src/agent-session-filters";
import {
  DISPLAYED_SESSION_STATUS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import { describe, expect, it } from "vitest";
import {
  isSessionStatusFacetValue,
  SESSION_STATUS_FILTER_OPTIONS,
  SessionStatusFacetValue,
} from "../session-status-filters";

describe("SESSION_STATUS_FILTER_OPTIONS", () => {
  it("binds the Failed label to the canonical ERROR value, never the 'failed' literal", () => {
    const failedOption = SESSION_STATUS_FILTER_OPTIONS.find(
      (option) => option.label === "Failed"
    );
    expect(failedOption?.value).toBe(SESSION_STATUS.ERROR);
  });

  it("only emits DISPLAYED_SESSION_STATUS values across every option", () => {
    const displayedValues = new Set<string>(
      Object.values(DISPLAYED_SESSION_STATUS)
    );
    for (const option of SESSION_STATUS_FILTER_OPTIONS) {
      expect(displayedValues.has(option.value)).toBe(true);
    }
  });

  it("offers the canonical Active/Inactive/Error filters and retires completed/abandoned (ISS-4586)", () => {
    const values = SESSION_STATUS_FILTER_OPTIONS.map((option) => option.value);
    expect(values).toEqual(
      expect.arrayContaining([
        SESSION_STATUS.ACTIVE,
        SESSION_STATUS.INACTIVE,
        SESSION_STATUS.ERROR,
      ])
    );
    expect(values).not.toContain("completed");
    expect(values).not.toContain("abandoned");
  });

  it("retires Waiting, Stale, and Unknown from the filter facet (ISS-9939 / ISS-10629)", () => {
    const values = SESSION_STATUS_FILTER_OPTIONS.map((option) => option.value);
    expect(values).not.toContain("waiting");
    expect(values).not.toContain("stale");
    expect(values).not.toContain("unknown");
    expect(values).toEqual([
      SESSION_STATUS.ACTIVE,
      SESSION_STATUS.INACTIVE,
      SESSION_STATUS.ERROR,
    ]);
  });

  it("stays a RUN-status vocabulary — no sync-lane value such as 'syncing' (ISS-4846)", () => {
    const values = SESSION_STATUS_FILTER_OPTIONS.map((option) => option.value);
    expect(values).not.toContain("syncing");
  });

  it("never sends the stale 'failed' wire value that matched zero cloud rows", () => {
    expect(
      SESSION_STATUS_FILTER_OPTIONS.some((option) => option.value === "failed")
    ).toBe(false);
  });
});

describe("SessionStatusFacetValue (ISS-4696 — one vocabulary declaration)", () => {
  it("is the sole source of the option list, in declaration order", () => {
    expect(SESSION_STATUS_FILTER_OPTIONS.map((option) => option.value)).toEqual(
      Object.values(SessionStatusFacetValue)
    );
  });

  it("labels every facet value from the shared badge label map", () => {
    for (const value of Object.values(SessionStatusFacetValue)) {
      const option = SESSION_STATUS_FILTER_OPTIONS.find(
        (candidate) => candidate.value === value
      );
      expect(option?.label).toBe(SESSION_STATUS_LABELS[value]);
    }
  });

  it("excludes the statuses ISS-4586 retired — now gone from the vocabulary too", () => {
    const facetValues: string[] = Object.values(SessionStatusFacetValue);
    expect(facetValues).not.toContain("completed");
    expect(facetValues).not.toContain("abandoned");
    expect(Object.values(SESSION_STATUS)).not.toContain("completed");
    expect(Object.values(SESSION_STATUS)).not.toContain("abandoned");
  });

  it("guards facet membership so a retired value can't resolve an option", () => {
    expect(isSessionStatusFacetValue(SessionStatusFacetValue.Inactive)).toBe(
      true
    );
    expect(isSessionStatusFacetValue("completed")).toBe(false);
    expect(isSessionStatusFacetValue("abandoned")).toBe(false);
    expect(isSessionStatusFacetValue("syncing")).toBe(false);
    expect(isSessionStatusFacetValue("waiting")).toBe(false);
    expect(isSessionStatusFacetValue("stale")).toBe(false);
    expect(isSessionStatusFacetValue("unknown")).toBe(false);
  });

  it("every facet value resolves an option, so a chip never falls back to the raw wire string", () => {
    for (const value of Object.values(SessionStatusFacetValue)) {
      const option = SESSION_STATUS_FILTER_OPTIONS.find(
        (candidate) => candidate.value === value
      );
      expect(option).toBeDefined();
      expect(option?.label).not.toBe(value);
    }
  });

  it("stays pinned to the shared filter-input SSOT so the facet and the MCP tool can't drift (ISS-4858)", () => {
    expect(Object.values(SessionStatusFacetValue)).toEqual([
      ...SESSION_STATUS_FILTER_VALUES,
    ]);
  });
});

import assert from "node:assert/strict";
import {
  AGENT_COMPONENT_INVENTORY_CAP,
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
} from "@repo/api/src/types/agent-component";
import {
  AGENT_COMPONENT_PAGE_DATA_MAX_FACET_VALUES,
  AGENT_COMPONENT_PAGE_SIZE,
} from "@repo/api/src/utils/agent-component-page-data";
import { test } from "vitest";
import {
  AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE,
  parseAgentComponentPageDataRequest,
} from "../src/main/dashboard/agent-components-page-data-local.js";

const WELL_FORMED = {
  filters: {
    kinds: [AgentComponentKind.Skill],
    collaborators: ["Ada"],
    sources: ["repo-a"],
    harnesses: [Harness.Codex],
    search: "orchestrator",
  },
  sortBy: AgentComponentSortKey.Invocations,
  sortDir: AgentComponentSortDir.Desc,
  page: 3,
  pageSize: 25,
  honestSource: true,
  dedupePluginRollups: true,
  startDate: "2026-06-01T00:00:00.000Z",
};

test("ISS-6822: a well-formed request survives parsing unchanged", () => {
  const request = parseAgentComponentPageDataRequest(WELL_FORMED);

  assert.deepEqual(request.filters.kinds, [AgentComponentKind.Skill]);
  assert.deepEqual(request.filters.collaborators, ["Ada"]);
  assert.deepEqual(request.filters.harnesses, [Harness.Codex]);
  assert.equal(request.filters.search, "orchestrator");
  assert.equal(request.sortBy, AgentComponentSortKey.Invocations);
  assert.equal(request.sortDir, AgentComponentSortDir.Desc);
  assert.equal(request.page, 3);
  assert.equal(request.pageSize, 25);
  assert.equal(request.honestSource, true);
  assert.equal(request.dedupePluginRollups, true);
  assert.equal(request.startDate, "2026-06-01T00:00:00.000Z");
});

test("ISS-6822: a renderer that predates a field still parses — absence defaults, closed", () => {
  const request = parseAgentComponentPageDataRequest({
    filters: { kinds: [], collaborators: [], sources: [], harnesses: [] },
    page: 0,
  });

  assert.equal(request.honestSource, false);
  assert.equal(request.dedupePluginRollups, false);
  assert.equal(request.startDate, undefined);
  assert.equal(request.sortBy, AgentComponentSortKey.Name);
  assert.equal(request.pageSize, AGENT_COMPONENT_PAGE_SIZE);
  assert.equal(request.filters.search, "");
});

test("ISS-6822: a narrowing this build cannot apply FAILS rather than being answered unnarrowed", () => {
  assert.throws(
    () =>
      parseAgentComponentPageDataRequest({
        ...WELL_FORMED,
        filters: { ...WELL_FORMED.filters, kinds: ["quantum-agent"] },
      }),
    (error: Error) =>
      error.message.includes(AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE)
  );
});

test("ISS-6822: a present-but-unusable ordering, page, or gate FAILS rather than defaulting", () => {
  for (const bad of [
    { ...WELL_FORMED, sortBy: "entropy" },
    { ...WELL_FORMED, page: "second" },
    { ...WELL_FORMED, honestSource: "yes" },
    { ...WELL_FORMED, pageSize: AGENT_COMPONENT_INVENTORY_CAP + 1 },
  ]) {
    assert.throws(
      () => parseAgentComponentPageDataRequest(bad),
      (error: Error) =>
        error.message.includes(AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE),
      `expected a rejection for ${JSON.stringify(bad).slice(0, 80)}`
    );
  }
});

test("ISS-6888: a prior-window bound is CARRIED to the reader, not rejected and not stripped", () => {
  const parsed = parseAgentComponentPageDataRequest({
    ...WELL_FORMED,
    prevStart: "2026-04-01T00:00:00.000Z",
    prevEnd: "2026-06-01T00:00:00.000Z",
  });
  assert.equal(parsed.prevStart, "2026-04-01T00:00:00.000Z");
  assert.equal(parsed.prevEnd, "2026-06-01T00:00:00.000Z");
});

test("ISS-6888: a prior-window bound of the wrong TYPE still FAILS", () => {
  for (const badBound of [
    { prevStart: 1_776_000_000_000 },
    { prevEnd: null },
    { prevStart: new Date("2026-04-01T00:00:00.000Z") },
  ]) {
    assert.throws(
      () => parseAgentComponentPageDataRequest({ ...WELL_FORMED, ...badBound }),
      (error: Error) =>
        error.message.includes(AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE),
      `expected a rejection for ${JSON.stringify(badBound)}`
    );
  }
});

test("#6725: an UNPARSABLE window bound FAILS instead of being dropped downstream", () => {
  for (const badBound of [
    { prevStart: "not-a-date" },
    { prevEnd: "not-a-date" },
    { startDate: "not-a-date" },
    { startDate: "2026-13-45T99:99:99.000Z" },
  ]) {
    assert.throws(
      () => parseAgentComponentPageDataRequest({ ...WELL_FORMED, ...badBound }),
      (error: Error) =>
        error.message.includes(AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE),
      `expected a rejection for ${JSON.stringify(badBound)}`
    );
  }
});

test("#6725: a HALF-specified prior window FAILS, the same way the HTTP validator rejects it", () => {
  for (const halfPair of [
    { prevStart: "2026-04-01T00:00:00.000Z" },
    { prevEnd: "2026-06-01T00:00:00.000Z" },
  ]) {
    assert.throws(
      () => parseAgentComponentPageDataRequest({ ...WELL_FORMED, ...halfPair }),
      (error: Error) =>
        error.message.includes(AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE),
      `expected a rejection for ${JSON.stringify(halfPair)}`
    );
  }

  const paired = parseAgentComponentPageDataRequest({
    ...WELL_FORMED,
    prevStart: "2026-04-01T00:00:00.000Z",
    prevEnd: "2026-06-01T00:00:00.000Z",
  });
  assert.equal(paired.prevStart, "2026-04-01T00:00:00.000Z");
  assert.equal(paired.prevEnd, "2026-06-01T00:00:00.000Z");
});

test("#6725: a bare calendar date is still ACCEPTED, matching the HTTP validator's permissiveness", () => {
  const bareDates = parseAgentComponentPageDataRequest({
    ...WELL_FORMED,
    startDate: "2026-07-14",
    prevStart: "2026-05-14",
    prevEnd: "2026-06-14",
  });

  assert.equal(bareDates.startDate, "2026-07-14");
  assert.equal(bareDates.prevStart, "2026-05-14");
  assert.equal(bareDates.prevEnd, "2026-06-14");
});

test("ISS-6888: the unwindowed-universe ask defaults CLOSED for a renderer that predates it", () => {
  const omitted = parseAgentComponentPageDataRequest(WELL_FORMED);
  assert.equal(omitted.unwindowedFacetUniverse, false);

  const asked = parseAgentComponentPageDataRequest({
    ...WELL_FORMED,
    unwindowedFacetUniverse: true,
  });
  assert.equal(asked.unwindowedFacetUniverse, true);
});

test("ISS-6822: omitting the prior window — the no-baseline case — still parses", () => {
  const omitted = parseAgentComponentPageDataRequest(WELL_FORMED);
  assert.equal(omitted.prevStart, undefined);
  assert.equal(omitted.prevEnd, undefined);

  const explicitlyUndefined = parseAgentComponentPageDataRequest({
    ...WELL_FORMED,
    prevStart: undefined,
    prevEnd: undefined,
  });
  assert.equal(explicitlyUndefined.prevStart, undefined);
  assert.equal(explicitlyUndefined.prevEnd, undefined);
  assert.equal(explicitlyUndefined.startDate, WELL_FORMED.startDate);
  assert.equal(explicitlyUndefined.filters.search, WELL_FORMED.filters.search);
});

test("ISS-6822: a missing or non-object request FAILS", () => {
  for (const value of [undefined, null, "not-a-request", 42]) {
    assert.throws(
      () => parseAgentComponentPageDataRequest(value),
      (error: Error) =>
        error.message.includes(AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE)
    );
  }
});

test("ISS-9073: a facet is de-duplicated and then capped at the SHARED cloud bound", () => {
  const repeated = parseAgentComponentPageDataRequest({
    ...WELL_FORMED,
    filters: {
      ...WELL_FORMED.filters,
      collaborators: Array.from(
        { length: AGENT_COMPONENT_PAGE_DATA_MAX_FACET_VALUES + 50 },
        () => "Ada"
      ),
    },
  });
  assert.deepEqual(repeated.filters.collaborators, ["Ada"]);

  const atCap = parseAgentComponentPageDataRequest({
    ...WELL_FORMED,
    filters: {
      ...WELL_FORMED.filters,
      sources: Array.from(
        { length: AGENT_COMPONENT_PAGE_DATA_MAX_FACET_VALUES },
        (_unused, index) => `repo-${index}`
      ),
    },
  });
  assert.equal(
    atCap.filters.sources.length,
    AGENT_COMPONENT_PAGE_DATA_MAX_FACET_VALUES
  );

  assert.throws(
    () =>
      parseAgentComponentPageDataRequest({
        ...WELL_FORMED,
        filters: {
          ...WELL_FORMED.filters,
          sources: Array.from(
            { length: AGENT_COMPONENT_PAGE_DATA_MAX_FACET_VALUES + 1 },
            (_unused, index) => `repo-${index}`
          ),
        },
      }),
    (error: Error) =>
      error.message.includes(AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE)
  );
});

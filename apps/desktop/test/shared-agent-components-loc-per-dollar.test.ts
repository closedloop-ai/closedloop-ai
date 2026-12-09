import assert from "node:assert/strict";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { LOC_SOURCE_GIT } from "@repo/api/src/utils/session-loc";
import { test } from "vitest";
import { foldPopulationLocPerDollar } from "../src/main/dashboard/shared-agent-components-loc-per-dollar.js";
import type { SharedAgentSessionLocCost } from "../src/main/session/session-loc-cost.js";

const SHARED = "session-shared";
const ALPHA_SOLO = "session-alpha-solo";
const BRAVO_SOLO = "session-bravo-solo";

function locCost(loc: number, cost: number): SharedAgentSessionLocCost {
  return {
    branch: null,
    cost,
    costMeasured: true,
    loc,
    locSource: LOC_SOURCE_GIT,
    repositoryFullName: null,
  };
}

function corpus() {
  return {
    components: [
      { kind: AgentComponentKind.Subagent, slug: "alpha" },
      { kind: AgentComponentKind.Subagent, slug: "bravo" },
    ],
    locCostBySession: new Map<string, SharedAgentSessionLocCost>([
      [SHARED, locCost(1000, 100)],
      [ALPHA_SOLO, locCost(100, 100)],
      [BRAVO_SOLO, locCost(200, 50)],
    ]),
    sessionIdsBySlug: new Map<string, Iterable<string>>([
      ["alpha", [SHARED, ALPHA_SOLO]],
      ["bravo", [SHARED, BRAVO_SOLO]],
    ]),
  };
}

test("desktop fold reads the union rate, matching the cloud twin", () => {
  const { components, sessionIdsBySlug, locCostBySession } = corpus();

  const result = foldPopulationLocPerDollar(
    components,
    sessionIdsBySlug,
    locCostBySession
  );

  assert.equal(result.locPerDollar, 5.2);
  assert.equal(result.sampleSize, 2);
});

test("desktop fold skips a non-finite or negative session", () => {
  const { components, sessionIdsBySlug, locCostBySession } = corpus();
  sessionIdsBySlug.set("alpha", [
    SHARED,
    ALPHA_SOLO,
    "bad-nan",
    "bad-negative",
  ]);
  locCostBySession.set("bad-nan", locCost(50, Number.NaN));
  locCostBySession.set("bad-negative", locCost(-5, -5));

  const result = foldPopulationLocPerDollar(
    components,
    sessionIdsBySlug,
    locCostBySession
  );

  assert.equal(result.locPerDollar, 5.2);
  assert.equal(result.sampleSize, 2);
});

test("desktop fold excludes a non-verifiable kind", () => {
  const { components, sessionIdsBySlug, locCostBySession } = corpus();
  sessionIdsBySlug.set("grep", ["session-tool"]);
  locCostBySession.set("session-tool", locCost(9000, 1));

  const result = foldPopulationLocPerDollar(
    [...components, { kind: AgentComponentKind.Tool, slug: "grep" }],
    sessionIdsBySlug,
    locCostBySession
  );

  assert.equal(result.locPerDollar, 5.2);
  assert.equal(result.sampleSize, 2);
});

test("desktop fold zeroes the sample when the union cannot be measured", () => {
  const result = foldPopulationLocPerDollar(
    [
      { kind: AgentComponentKind.Subagent, slug: "alpha" },
      { kind: AgentComponentKind.Subagent, slug: "bravo" },
    ],
    new Map<string, Iterable<string>>([
      ["alpha", ["a"]],
      ["bravo", ["b"]],
    ]),
    new Map<string, SharedAgentSessionLocCost>([
      ["a", locCost(400, 0)],
      ["b", locCost(600, 0)],
    ])
  );

  assert.equal(result.locPerDollar, null);
  assert.equal(result.sampleSize, 0);
});

test("desktop fold counts a measured zero cost, matching the cloud twin", () => {
  const { components, sessionIdsBySlug, locCostBySession } = corpus();
  sessionIdsBySlug.set("bravo", [SHARED, BRAVO_SOLO, "free"]);
  locCostBySession.set("free", locCost(50, 0));

  const result = foldPopulationLocPerDollar(
    components,
    sessionIdsBySlug,
    locCostBySession
  );

  assert.equal(result.locPerDollar, 5.4);
  assert.equal(result.sampleSize, 2);
});

test("desktop fold drops a session whose cost was not measured", () => {
  const { components, sessionIdsBySlug, locCostBySession } = corpus();
  sessionIdsBySlug.set("bravo", [SHARED, BRAVO_SOLO, "unmeasured"]);
  locCostBySession.set("unmeasured", {
    ...locCost(50, 0),
    costMeasured: false,
  });

  const result = foldPopulationLocPerDollar(
    components,
    sessionIdsBySlug,
    locCostBySession
  );

  assert.equal(result.locPerDollar, 5.2);
  assert.equal(result.sampleSize, 2);
});

import assert from "node:assert/strict";
import {
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import type { AgentComponentPageDataRequest } from "@repo/api/src/utils/agent-component-page-data";
import { test } from "vitest";
import {
  AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE,
  agentComponentsPageDataLocal,
  parseAgentComponentPageDataRequest,
} from "../src/main/dashboard/agent-components-page-data-local.js";
import {
  insertComponent,
  insertUsage,
} from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const SEEDED_SKILLS = 7;
const PAGE_SIZE = 3;

function request(
  overrides: Partial<AgentComponentPageDataRequest> = {}
): AgentComponentPageDataRequest {
  return {
    filters: {
      kinds: [],
      collaborators: [],
      sources: [],
      harnesses: [],
      search: "",
    },
    sortBy: AgentComponentSortKey.Name,
    sortDir: AgentComponentSortDir.Asc,
    page: 0,
    pageSize: PAGE_SIZE,
    honestSource: false,
    dedupePluginRollups: false,
    unwindowedFacetUniverse: true,
    ...overrides,
  };
}

async function seedSkills(
  prisma: Parameters<typeof insertComponent>[0]
): Promise<void> {
  for (let index = 0; index < SEEDED_SKILLS; index += 1) {
    const key = `skill-${String(index).padStart(2, "0")}`;
    await insertComponent(prisma, {
      id: `c-${key}`,
      kind: "skill",
      externalId: `ext-${key}`,
      key,
      source: index % 2 === 0 ? "repo-a" : "repo-b",
    });
    await insertUsage(prisma, {
      sessionId: `s-${key}`,
      kind: "skill",
      key,
      agentComponentId: `c-${key}`,
      invocations: index + 1,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    });
  }
}

const CURRENT_WINDOW_START = "2026-05-01T00:00:00.000Z";
const PRIOR_WINDOW_START = "2026-01-01T00:00:00.000Z";
const ACTIVE_COMPONENT_NAME = "active-skill";
const ACTIVE_SOURCE = "repo-active";
const IDLE_SOURCE = "repo-idle";
const ACTIVE_INVOCATIONS = 4;
const IDLE_INVOCATIONS = 9;

async function seedSplitWindow(
  prisma: Parameters<typeof insertComponent>[0]
): Promise<void> {
  const rows = [
    {
      key: ACTIVE_COMPONENT_NAME,
      source: ACTIVE_SOURCE,
      invocations: ACTIVE_INVOCATIONS,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    },
    {
      key: "idle-skill",
      source: IDLE_SOURCE,
      invocations: IDLE_INVOCATIONS,
      lastInvokedAt: "2026-02-01T00:00:00.000Z",
    },
  ];
  for (const row of rows) {
    await insertComponent(prisma, {
      id: `c-${row.key}`,
      kind: "skill",
      externalId: `ext-${row.key}`,
      key: row.key,
      source: row.source,
    });
    await insertUsage(prisma, {
      sessionId: `s-${row.key}`,
      kind: "skill",
      key: row.key,
      agentComponentId: `c-${row.key}`,
      invocations: row.invocations,
      lastInvokedAt: row.lastInvokedAt,
    });
  }
}

test("ISS-6822: the desktop page-data read returns ONE page while its total and facets describe the whole population", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedSkills(prisma);

    const result = await agentComponentsPageDataLocal(prisma, request());

    assert.equal(result.items.length, PAGE_SIZE);
    assert.equal(result.filteredTotal, SEEDED_SKILLS);
    assert.equal(result.current.components, SEEDED_SKILLS);
    assert.equal(result.totalPages, Math.ceil(SEEDED_SKILLS / PAGE_SIZE));

    const sourceCounts = Object.fromEntries(
      result.facets.sources.map((option) => [option.id, option.count])
    );
    assert.equal(
      sourceCounts["repo-a"] + sourceCounts["repo-b"],
      SEEDED_SKILLS
    );
  } finally {
    await close();
  }
});

test("ISS-6822: a later page is the next slice of the SAME ordering, not a re-read", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedSkills(prisma);

    const first = await agentComponentsPageDataLocal(prisma, request());
    const second = await agentComponentsPageDataLocal(
      prisma,
      request({ page: 1 })
    );

    assert.equal(second.page, 1);
    const firstNames = first.items.map((row) => row.name);
    const secondNames = second.items.map((row) => row.name);
    assert.deepEqual(
      firstNames.filter((name) => secondNames.includes(name)),
      [],
      "pages must not overlap"
    );
    assert.deepEqual(
      [...firstNames, ...secondNames],
      [...firstNames, ...secondNames]
        .slice()
        .sort((a, b) => a.localeCompare(b)),
      "the two pages together must continue one ascending order"
    );
  } finally {
    await close();
  }
});

test("ISS-6888: the desktop read serves a REAL prior-window baseline when both bounds are sent", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedSplitWindow(prisma);

    const result = await agentComponentsPageDataLocal(
      prisma,
      request({
        startDate: CURRENT_WINDOW_START,
        prevStart: PRIOR_WINDOW_START,
        prevEnd: CURRENT_WINDOW_START,
      })
    );

    assert.equal(result.current.components, 1);
    assert.notEqual(result.previous, undefined);
    assert.equal(result.previous?.components, 1);
    assert.deepEqual(
      result.items.map((row) => row.name),
      [ACTIVE_COMPONENT_NAME]
    );
    assert.equal(result.previous?.invocations, IDLE_INVOCATIONS);
    assert.equal(result.current.invocations, ACTIVE_INVOCATIONS);
  } finally {
    await close();
  }
});

test("ISS-6888: no prior-window bounds still means NO baseline, never a zeroed one", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedSplitWindow(prisma);

    const result = await agentComponentsPageDataLocal(
      prisma,
      request({ startDate: CURRENT_WINDOW_START })
    );

    assert.equal("previous" in result, false);
    assert.equal(result.previous, undefined);
  } finally {
    await close();
  }
});

test("ISS-6888: the facet universe stays UNWINDOWED, so a source idle in the window keeps its option", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedSplitWindow(prisma);

    const result = await agentComponentsPageDataLocal(
      prisma,
      request({ startDate: CURRENT_WINDOW_START })
    );

    const sourceCounts = Object.fromEntries(
      result.facets.sources.map((option) => [option.id, option.count])
    );
    assert.ok(
      IDLE_SOURCE in sourceCounts,
      `expected "${IDLE_SOURCE}" to remain a filter option, got ${JSON.stringify(sourceCounts)}`
    );
    assert.equal(sourceCounts[IDLE_SOURCE], 0);
    assert.equal(sourceCounts[ACTIVE_SOURCE], 1);
  } finally {
    await close();
  }
});

test("ISS-6888: a HALF-specified prior window is no baseline, exactly as an omitted one", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedSplitWindow(prisma);

    for (const halfPair of [
      { prevStart: PRIOR_WINDOW_START },
      { prevEnd: CURRENT_WINDOW_START },
    ]) {
      const result = await agentComponentsPageDataLocal(
        prisma,
        request({ startDate: CURRENT_WINDOW_START, ...halfPair })
      );

      assert.equal(
        "previous" in result,
        false,
        `expected no baseline for ${JSON.stringify(halfPair)}`
      );
      assert.equal(result.previous, undefined);
    }
  } finally {
    await close();
  }
});

test("ISS-6888: the unwindowed universe is only read when the caller ASKS for it", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedSplitWindow(prisma);

    const withheld = await agentComponentsPageDataLocal(
      prisma,
      request({
        startDate: CURRENT_WINDOW_START,
        unwindowedFacetUniverse: false,
      })
    );

    const sourceCounts = Object.fromEntries(
      withheld.facets.sources.map((option) => [option.id, option.count])
    );
    assert.equal(IDLE_SOURCE in sourceCounts, false);
    assert.equal(sourceCounts[ACTIVE_SOURCE], 1);
    assert.deepEqual(
      withheld.items.map((row) => row.name),
      [ACTIVE_COMPONENT_NAME]
    );
  } finally {
    await close();
  }
});

test("ISS-6888: with NO window selected the universe is the current population, not a second read", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedSplitWindow(prisma);

    const result = await agentComponentsPageDataLocal(prisma, request());

    const sourceCounts = Object.fromEntries(
      result.facets.sources.map((option) => [option.id, option.count])
    );
    assert.equal(sourceCounts[ACTIVE_SOURCE], 1);
    assert.equal(sourceCounts[IDLE_SOURCE], 1);
  } finally {
    await close();
  }
});

test("ISS-6822: a facet narrowing is applied to the rows AND to the totals they are counted in", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedSkills(prisma);

    const narrowed = await agentComponentsPageDataLocal(
      prisma,
      request({
        filters: {
          kinds: [],
          collaborators: [],
          sources: ["repo-a"],
          harnesses: [],
          search: "",
        },
      })
    );

    const expected = Math.ceil(SEEDED_SKILLS / 2);
    assert.equal(narrowed.filteredTotal, expected);
    assert.equal(narrowed.current.components, expected);
    assert.ok(narrowed.items.every((row) => row.source === "repo-a"));
  } finally {
    await close();
  }
});

test("#6725: an UNPARSABLE prevStart never reaches the read as a whole-history baseline", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedSplitWindow(prisma);

    const malformed = {
      ...request({ startDate: CURRENT_WINDOW_START }),
      prevStart: "not-a-date",
      prevEnd: CURRENT_WINDOW_START,
    };

    assert.throws(
      () => parseAgentComponentPageDataRequest(malformed),
      (error: Error) =>
        error.message.includes(AGENT_COMPONENTS_PAGE_DATA_BAD_REQUEST_CODE),
      "a half-valid prior window must be refused before any population is read"
    );

    const wellFormed = await agentComponentsPageDataLocal(
      prisma,
      parseAgentComponentPageDataRequest({
        ...malformed,
        prevStart: PRIOR_WINDOW_START,
      })
    );

    assert.equal(wellFormed.previous?.invocations, IDLE_INVOCATIONS);
    assert.equal(wellFormed.previous?.components, 1);
    assert.equal(wellFormed.current.invocations, ACTIVE_INVOCATIONS);
  } finally {
    await close();
  }
});

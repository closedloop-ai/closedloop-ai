import assert from "node:assert/strict";
import {
  SESSION_COST_FILTER_OPTIONS,
  SESSION_UNKNOWN_COST_BUCKET_ID,
  SessionChangePresenceId,
  SessionPrAssociationId,
} from "@repo/api/src/agent-session-filters";
import { SESSION_AUTONOMY_TIER_FILTER_OPTIONS } from "@repo/api/src/session-autonomy-tiers";
import { describe, test } from "vitest";
import { SessionListCursorSortKey } from "../src/main/agent-sync/agent-session-read-model.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  canPageWindowAndSortBeforeHydration,
  hasNoLocalFacetFilters,
  lightweightUsageLoadFitsQuery,
} from "../src/main/session/session-read-fast-paths.js";
import type { SanitizedQuery } from "../src/main/session/shared-agent-sessions-query.js";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../src/shared/session-date-window-contract.js";

const ALL_COST_OPTION_IDS = SESSION_COST_FILTER_OPTIONS.map(
  (option) => option.id
);
const NUMERIC_COST_OPTION_IDS = ALL_COST_OPTION_IDS.filter(
  (id) => id !== SESSION_UNKNOWN_COST_BUCKET_ID
);

const ONE_AUTONOMY_TIER = SESSION_AUTONOMY_TIER_FILTER_OPTIONS.map(
  (option) => option.value
).slice(0, 1);

type CostSelectionCase = {
  name: string;
  costBuckets: string[];
  admitted: boolean;
};

const COST_SELECTION_CASES: readonly CostSelectionCase[] = [
  { name: "no cost selection", costBuckets: [], admitted: true },
  {
    name: "every cost state (exhaustive)",
    costBuckets: [...ALL_COST_OPTION_IDS],
    admitted: true,
  },
  {
    name: "every cost state, duplicated",
    costBuckets: [...ALL_COST_OPTION_IDS, ...ALL_COST_OPTION_IDS],
    admitted: true,
  },
  {
    name: "every cost state plus an unrecognized id",
    costBuckets: [...ALL_COST_OPTION_IDS, "not_a_bucket"],
    admitted: true,
  },
  {
    name: "every numeric bucket but not Unknown",
    costBuckets: [...NUMERIC_COST_OPTION_IDS],
    admitted: false,
  },
  {
    name: "Unknown alone",
    costBuckets: [SESSION_UNKNOWN_COST_BUCKET_ID],
    admitted: false,
  },
  {
    name: "one numeric bucket alone",
    costBuckets: [NUMERIC_COST_OPTION_IDS[0] ?? ""],
    admitted: false,
  },
  {
    name: "one short of exhaustive",
    costBuckets: ALL_COST_OPTION_IDS.slice(1),
    admitted: false,
  },
  {
    name: "an unrecognized id alone",
    costBuckets: ["not_a_bucket"],
    admitted: false,
  },
  {
    name: "as many unrecognized ids as there are cost states",
    costBuckets: ALL_COST_OPTION_IDS.map((_, index) => `junk_${index}`),
    admitted: false,
  },
];

describe("the ISS-4481 exhaustive-cost carve-out, in both copies", () => {
  test("the cost vocabulary still has the shape this table assumes", () => {
    assert.ok(
      ALL_COST_OPTION_IDS.includes(SESSION_UNKNOWN_COST_BUCKET_ID),
      "Unknown must be a selectable cost state"
    );
    assert.ok(
      NUMERIC_COST_OPTION_IDS.length >= 2,
      "expected at least two numeric buckets beside Unknown"
    );
  });

  for (const scenario of COST_SELECTION_CASES) {
    test(`${scenario.name}: both copies agree`, () => {
      const sanitized = query({ costBuckets: scenario.costBuckets });
      const listAdmits = hasNoLocalFacetFilters(sanitized);
      const usageAdmits = lightweightUsageLoadFitsQuery(sanitized);

      assert.equal(
        listAdmits,
        scenario.admitted,
        "hasNoLocalFacetFilters disagreed with the expected carve-out"
      );
      assert.equal(
        usageAdmits,
        scenario.admitted,
        "lightweightUsageLoadFitsQuery disagreed with the expected carve-out"
      );
      assert.equal(
        listAdmits,
        usageAdmits,
        "the two copies of the ISS-4481 carve-out have drifted apart"
      );
    });
  }
});

const LIST_FALLBACK_FACETS: readonly Partial<SanitizedQuery>[] = [
  { harnesses: ["claude"] },
  { models: ["opus"] },
  { autonomyTiers: [...ONE_AUTONOMY_TIER] },
  { costBuckets: [SESSION_UNKNOWN_COST_BUCKET_ID] },
  { changePresence: [SessionChangePresenceId.HasChanges] },
  { prAssociation: [SessionPrAssociationId.HasPr] },
];

const USAGE_FALLBACK_FACETS: readonly Partial<SanitizedQuery>[] = [
  { search: "auth" },
  { autonomyTiers: [...ONE_AUTONOMY_TIER] },
  { costBuckets: [SESSION_UNKNOWN_COST_BUCKET_ID] },
  { changePresence: [SessionChangePresenceId.HasChanges] },
  { prAssociation: [SessionPrAssociationId.HasPr] },
];

describe("the facet vocabularies these tables derive from", () => {
  test("Autonomy still offers a selectable tier", () => {
    assert.equal(ONE_AUTONOMY_TIER.length, 1);
  });
});

describe("hasNoLocalFacetFilters", () => {
  test("an unfiltered query has no local facet filters", () => {
    assert.equal(hasNoLocalFacetFilters(query({})), true);
  });

  for (const facet of LIST_FALLBACK_FACETS) {
    test(`${describeFacet(facet)} forces the in-memory matcher`, () => {
      assert.equal(hasNoLocalFacetFilters(query(facet)), false);
    });
  }

  test("it ignores the facets other admission predicates own", () => {
    assert.equal(hasNoLocalFacetFilters(query({ search: "auth" })), true);
    assert.equal(
      hasNoLocalFacetFilters(query({ repositories: ["closedloop-ai/x"] })),
      true
    );
    assert.equal(hasNoLocalFacetFilters(query({ statuses: ["active"] })), true);
    assert.equal(
      hasNoLocalFacetFilters(query({ startDate: new Date("2026-01-01") })),
      true
    );
  });
});

describe("lightweightUsageLoadFitsQuery", () => {
  test("an unfiltered query fits the lightweight usage load", () => {
    assert.equal(lightweightUsageLoadFitsQuery(query({})), true);
  });

  for (const facet of USAGE_FALLBACK_FACETS) {
    test(`${describeFacet(facet)} forces the full hydrate`, () => {
      assert.equal(lightweightUsageLoadFitsQuery(query(facet)), false);
    });
  }

  test("harness, model and repository stay on the lightweight rows", () => {
    assert.equal(
      lightweightUsageLoadFitsQuery(query({ harnesses: ["claude"] })),
      true
    );
    assert.equal(
      lightweightUsageLoadFitsQuery(query({ models: ["opus"] })),
      true
    );
    assert.equal(
      lightweightUsageLoadFitsQuery(
        query({ repositories: ["closedloop-ai/x"] })
      ),
      true
    );
  });

  test("the two predicates diverge exactly where their rows do", () => {
    const harnessOnly = query({ harnesses: ["claude"] });
    assert.equal(hasNoLocalFacetFilters(harnessOnly), false);
    assert.equal(lightweightUsageLoadFitsQuery(harnessOnly), true);

    const searchOnly = query({ search: "auth" });
    assert.equal(hasNoLocalFacetFilters(searchOnly), true);
    assert.equal(lightweightUsageLoadFitsQuery(searchOnly), false);
  });
});

const REQUIRED_SOURCE_READS = {
  listAllSessionCursorRows: () => [],
  listUpdatedSessionCursorRows: () => [],
  loadSyncedSessions: () => [],
};

const REPO_SCOPED_SOURCE: AgentSessionSyncSource = {
  ...REQUIRED_SOURCE_READS,
  listRepositoryScopedSessionIds: () => [],
};

const UNSCOPED_SOURCE: AgentSessionSyncSource = {
  ...REQUIRED_SOURCE_READS,
};

type WindowAndSortCase = {
  name: string;
  source: AgentSessionSyncSource;
  overrides: Partial<SanitizedQuery>;
  expected: boolean;
};

const WINDOW_AND_SORT_CASES: readonly WindowAndSortCase[] = [
  {
    name: "arm 1: neither windowed nor sorted, no repo scoping available",
    source: UNSCOPED_SOURCE,
    overrides: {},
    expected: true,
  },
  {
    name: "arm 1: neither windowed nor sorted, repo selection present",
    source: REPO_SCOPED_SOURCE,
    overrides: { repositories: ["closedloop-ai/x"] },
    expected: true,
  },
  {
    name: "arm 2: a start bound with no repository selection",
    source: REPO_SCOPED_SOURCE,
    overrides: { startDate: new Date("2026-01-01") },
    expected: false,
  },
  {
    name: "arm 2: an end bound with no repository selection",
    source: REPO_SCOPED_SOURCE,
    overrides: { endDate: new Date("2026-02-01") },
    expected: false,
  },
  {
    name: "arm 2: a cursor sort with no repository selection",
    source: REPO_SCOPED_SOURCE,
    overrides: { sortBy: SessionListCursorSortKey.LastActivity },
    expected: false,
  },
  {
    name: "arm 2: a repository selection the source cannot scope",
    source: UNSCOPED_SOURCE,
    overrides: {
      repositories: ["closedloop-ai/x"],
      startDate: new Date("2026-01-01"),
    },
    expected: false,
  },
  {
    name: "arm 3: a window a repository-scoped read can push down",
    source: REPO_SCOPED_SOURCE,
    overrides: {
      repositories: ["closedloop-ai/x"],
      startDate: new Date("2026-01-01"),
      endDate: new Date("2026-02-01"),
    },
    expected: true,
  },
  {
    name: "arm 3: the real Sessions request shape (window plus lastActivity)",
    source: REPO_SCOPED_SOURCE,
    overrides: {
      repositories: ["closedloop-ai/x"],
      startDate: new Date("2026-01-01"),
      sortBy: SessionListCursorSortKey.LastActivity,
    },
    expected: true,
  },
  {
    name: "arm 3: a started sort",
    source: REPO_SCOPED_SOURCE,
    overrides: {
      repositories: ["closedloop-ai/x"],
      sortBy: SessionListCursorSortKey.Started,
    },
    expected: true,
  },
  {
    name: "arm 3: a sort the cursor SQL has no column for",
    source: REPO_SCOPED_SOURCE,
    overrides: { repositories: ["closedloop-ai/x"], sortBy: "cost" },
    expected: false,
  },
  {
    name: "arm 3: a pushable window undone by an unpushable sort",
    source: REPO_SCOPED_SOURCE,
    overrides: {
      repositories: ["closedloop-ai/x"],
      startDate: new Date("2026-01-01"),
      sortBy: "cost",
    },
    expected: false,
  },
  {
    name: "arm 3: the Updated key is not a request-selectable sort",
    source: REPO_SCOPED_SOURCE,
    overrides: {
      repositories: ["closedloop-ai/x"],
      sortBy: SessionListCursorSortKey.Updated,
    },
    expected: false,
  },
  {
    name: "arm 3: a pushable lead rule with a second rule (ISS-14253)",
    source: REPO_SCOPED_SOURCE,
    overrides: {
      repositories: ["closedloop-ai/x"],
      sortBy: SessionListCursorSortKey.LastActivity,
      sortRules: [
        { column: SessionListCursorSortKey.LastActivity, dir: "desc" },
        { column: "cost", dir: "asc" },
      ],
    },
    expected: false,
  },
];

describe("canPageWindowAndSortBeforeHydration", () => {
  for (const scenario of WINDOW_AND_SORT_CASES) {
    test(scenario.name, () => {
      assert.equal(
        canPageWindowAndSortBeforeHydration(
          scenario.source,
          query(scenario.overrides)
        ),
        scenario.expected
      );
    });
  }
});

function describeFacet(facet: Partial<SanitizedQuery>): string {
  return Object.keys(facet).join("+");
}

function query(overrides: Partial<SanitizedQuery>): SanitizedQuery {
  return {
    startDate: null,
    endDate: null,
    dateWindowField: SESSIONS_SURFACE_DATE_WINDOW_FIELD,
    completedAfter: null,
    harness: null,
    status: null,
    statuses: [],
    userId: null,
    userIds: [],
    scopeUnsatisfiable: false,
    repositories: [],
    harnesses: [],
    models: [],
    autonomyTiers: [],
    costBuckets: [],
    changePresence: [],
    prAssociation: [],
    priorities: [],
    quality: "all",
    search: null,
    countOnly: false,
    limit: 50,
    offset: 0,
    sortBy: null,
    sortDir: "desc",
    hasUnsupportedCloudFilter: false,
    group: null,
    sortRules:
      overrides.sortBy === undefined || overrides.sortBy === null
        ? []
        : [{ column: overrides.sortBy, dir: overrides.sortDir ?? "desc" }],
    ...overrides,
  };
}

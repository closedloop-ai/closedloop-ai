import {
  AgentComponentKind,
  type AgentComponentKind as AgentComponentKindType,
} from "@repo/api/src/types/agent-component";
import { LOC_SOURCE_GIT } from "@repo/api/src/utils/session-loc";
import { describe, expect, it } from "vitest";
import type { SyncedAgentSession } from "../../desktop/src/main/agent-sync/agent-session-sync-contract.js";
import { foldPopulationLocPerDollar as foldLocalPopulation } from "../../desktop/src/main/dashboard/shared-agent-components-loc-per-dollar.js";
import {
  type SharedAgentSessionLocCost,
  sessionLocCost,
} from "../../desktop/src/main/session/session-loc-cost.js";
import { sumTokenUsage } from "../../desktop/src/main/session/session-usage-totals.js";
import {
  foldPopulationLocPerDollar as foldCloudPopulation,
  type SessionLocCost,
  storedSessionCostCoverage,
} from "../app/agent-components/loc-per-dollar";

const SESSION_ID = "session-parity";
const COMPONENT_SLUG = "subagent-parity";
const SESSION_LOC = 400;

type TokenRow = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number | null;
};

type ParityCase = {
  name: string;
  sharedCostUsd: number | null | undefined;
  tokenRows: TokenRow[];
  expectedMeasured: boolean;
  expectedLocPerDollar: number | null;
};

function tokenRow(estimatedCostUsd: number | null): TokenRow {
  return {
    model: "claude-opus-4",
    inputTokens: 10,
    outputTokens: 3,
    cacheReadTokens: 5,
    cacheWriteTokens: 2,
    estimatedCostUsd,
  };
}

const PARITY_CASES: ParityCase[] = [
  {
    name: "a fully priced session",
    sharedCostUsd: 0.25,
    tokenRows: [tokenRow(0.25)],
    expectedMeasured: true,
    expectedLocPerDollar: 1600,
  },
  {
    name: "a session priced at exactly $0 (measured, not absent)",
    sharedCostUsd: 0,
    tokenRows: [tokenRow(0)],
    expectedMeasured: true,
    expectedLocPerDollar: null,
  },
  {
    name: "a session nothing could price",
    sharedCostUsd: null,
    tokenRows: [tokenRow(null)],
    expectedMeasured: false,
    expectedLocPerDollar: null,
  },
  {
    name: "a web-search-only session, priced from metadata with no token rows",
    sharedCostUsd: 0.5,
    tokenRows: [],
    expectedMeasured: true,
    expectedLocPerDollar: 800,
  },
  {
    name: "a partial token sum, whose authoritative whole-session cost is null",
    sharedCostUsd: null,
    tokenRows: [tokenRow(0.25), tokenRow(null)],
    expectedMeasured: false,
    expectedLocPerDollar: null,
  },
  {
    name: "a corrupt non-finite cost crossing the sync boundary",
    sharedCostUsd: Number.NaN,
    tokenRows: [tokenRow(0.25)],
    expectedMeasured: false,
    expectedLocPerDollar: null,
  },
  {
    name: "a corrupt negative cost crossing the sync boundary",
    sharedCostUsd: -1,
    tokenRows: [tokenRow(0.25)],
    expectedMeasured: false,
    expectedLocPerDollar: null,
  },
];

function localEntry(parityCase: ParityCase): SharedAgentSessionLocCost {
  const session = {
    branch: null,
    gitDiffStats: {
      linesAdded: SESSION_LOC,
      linesRemoved: 0,
      source: LOC_SOURCE_GIT,
    },
    tokenUsageByModel: parityCase.tokenRows,
    ...(parityCase.sharedCostUsd === undefined
      ? {}
      : { sessionAnalytics: { estimatedCostUsd: parityCase.sharedCostUsd } }),
  } as unknown as SyncedAgentSession;
  return sessionLocCost(session, sumTokenUsage(session));
}

function cloudEntry(parityCase: ParityCase): SessionLocCost {
  const { cost, costMeasured } = storedSessionCostCoverage(
    parityCase.sharedCostUsd ?? null
  );
  return {
    branch: null,
    cost,
    costMeasured,
    loc: SESSION_LOC,
    locSource: LOC_SOURCE_GIT,
    repositoryFullName: null,
    tokens: null,
  };
}

const COMPONENTS: readonly { slug: string; kind: AgentComponentKindType }[] = [
  { slug: COMPONENT_SLUG, kind: AgentComponentKind.Subagent },
];

function sessionIdsBySlug(): Map<string, Iterable<string>> {
  return new Map([[COMPONENT_SLUG, [SESSION_ID]]]);
}

describe("Local/Cloud LOC/$ cost-coverage parity", () => {
  it.each(PARITY_CASES)("agrees on $name", (parityCase) => {
    const local = localEntry(parityCase);
    const cloud = cloudEntry(parityCase);

    expect(local.costMeasured).toBe(parityCase.expectedMeasured);
    expect(cloud.costMeasured).toBe(parityCase.expectedMeasured);
    expect(local.costMeasured).toBe(cloud.costMeasured);

    const localFold = foldLocalPopulation(
      COMPONENTS,
      sessionIdsBySlug(),
      new Map([[SESSION_ID, local]])
    );
    const cloudFold = foldCloudPopulation(
      COMPONENTS,
      sessionIdsBySlug(),
      new Map([[SESSION_ID, cloud]])
    );
    expect(localFold).toEqual(cloudFold);
    expect(localFold.locPerDollar).toBe(parityCase.expectedLocPerDollar);
  });

  it("counts a measured $0 session in BOTH populations, not neither", () => {
    const measuredZero: ParityCase = {
      name: "measured zero",
      sharedCostUsd: 0,
      tokenRows: [tokenRow(0)],
      expectedMeasured: true,
      expectedLocPerDollar: null,
    };
    const local = localEntry(measuredZero);
    const cloud = cloudEntry(measuredZero);

    expect(local.cost).toBe(0);
    expect(cloud.cost).toBe(0);
    expect(local.costMeasured).toBe(true);
    expect(cloud.costMeasured).toBe(true);

    const localFold = foldLocalPopulation(
      COMPONENTS,
      sessionIdsBySlug(),
      new Map([[SESSION_ID, local]])
    );
    const cloudFold = foldCloudPopulation(
      COMPONENTS,
      sessionIdsBySlug(),
      new Map([[SESSION_ID, cloud]])
    );
    expect(localFold).toEqual(cloudFold);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

import {
  matchesUsageSearchOr,
  type UsageSearchOr,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import { usageSearchWhere } from "../org-population-reads";

const MCP_KEY = "Mcp__closedloop__ping";
const MCP_DECOY_KEY = "mcpXXclosedloopYYping";
const KIND = "mcp_tool";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("usageSearchWhere identity arm (ISS-6756)", () => {
  it("readmits a name-matched identity by its persisted fold, with no ILIKE", () => {
    const where = usageSearchWhere({
      search: "ping",
      nameMatchedIdentities: [{ kind: KIND, key: MCP_KEY }],
    });

    expect(where.OR).toEqual([
      { componentKey: { contains: "ping", mode: "insensitive" } },
      { componentKind: KIND, componentKeyNormalized: "mcp__closedloop__ping" },
    ]);
    expect(JSON.stringify(where.OR?.[1])).not.toContain("insensitive");
  });

  it("does not readmit a different component whose key differs only where the `_`s are", () => {
    const or = usageSearchWhere({
      search: "closedloop__ping",
      nameMatchedIdentities: [{ kind: KIND, key: MCP_KEY }],
    }).OR as UsageSearchOr;

    expect(
      matchesUsageSearchOr({ componentKind: KIND, componentKey: MCP_KEY }, or)
    ).toBe(true);
    expect(
      matchesUsageSearchOr(
        { componentKind: KIND, componentKey: MCP_DECOY_KEY },
        or
      )
    ).toBe(false);
  });

  it("emits no predicate at all when there is no search facet", () => {
    expect(usageSearchWhere(null)).toEqual({});
    expect(
      usageSearchWhere({ search: undefined, nameMatchedIdentities: [] })
    ).toEqual({});
  });
});

import type { AgentComponentInvocationAttributionStatus } from "@repo/api/src/types/agent-component-invocation";
import { describe, expect, it, vi } from "vitest";
import { loadAgentComponentInvocationReadPage } from "../service/invocation-read";

const ORGANIZATION_ID = "org-1";
const KIND = "subagent";
const RAW_CASE_KEY = "Explore";
const FOLDED_KEY = "explore";
const INVENTORY_IDS = ["component-1", "component-2"];

type CapturedArgs = { where?: Record<string, unknown> };

type ReadCapture = {
  findMany: CapturedArgs[];
  groupBy: CapturedArgs[];
};

describe("loadAgentComponentInvocationReadPage fallback predicate", () => {
  it("matches the persisted folded key instead of an ILIKE on componentKey", async () => {
    const captured = await runRead({ inventoryIds: INVENTORY_IDS });
    const fallback = fallbackArm(captured.findMany[0]);

    expect(fallback).toEqual({
      agentComponentId: null,
      componentKind: KIND,
      componentKeyNormalized: FOLDED_KEY,
    });
    expect(fallback).not.toHaveProperty("componentKey");
  });

  it("applies the same predicate to the UNCAPPED groupBy, not only the capped findMany", async () => {
    const captured = await runRead({ inventoryIds: INVENTORY_IDS });

    expect(captured.groupBy[0].where).toEqual(captured.findMany[0].where);
  });

  it("keeps the inventory arm intact beside the fallback", async () => {
    const captured = await runRead({ inventoryIds: INVENTORY_IDS });

    expect(orClauses(captured.findMany[0])[0]).toEqual({
      agentComponentId: { in: INVENTORY_IDS },
    });
    expect(orClauses(captured.findMany[0])).toHaveLength(2);
  });

  it("collapses to the fallback alone for an orphan-only component", async () => {
    const captured = await runRead({ inventoryIds: [] });

    expect(orClauses(captured.findMany[0])).toHaveLength(1);
    expect(fallbackArm(captured.findMany[0])).toEqual({
      agentComponentId: null,
      componentKind: KIND,
      componentKeyNormalized: FOLDED_KEY,
    });
  });

  it("still scopes every read to the requesting organization", async () => {
    const captured = await runRead({ inventoryIds: INVENTORY_IDS });

    expect(captured.findMany[0].where?.generation).toEqual({
      activeAt: { not: null },
      completedAt: { not: null },
      session: { artifact: { organizationId: ORGANIZATION_ID } },
    });
  });
});

async function runRead(options: {
  inventoryIds: string[];
}): Promise<ReadCapture> {
  const capture: ReadCapture = { findMany: [], groupBy: [] };
  const findMany = vi.fn((args: CapturedArgs) => {
    capture.findMany.push(args);
    return Promise.resolve([]);
  });
  const groupBy = vi.fn((args: CapturedArgs) => {
    capture.groupBy.push(args);
    return Promise.resolve(
      [] as {
        attributionStatus: AgentComponentInvocationAttributionStatus;
        _count: { _all: number };
      }[]
    );
  });
  const db = {
    agentComponentInvocation: { findMany, groupBy },
    sourceOccurrence: { findMany: vi.fn(() => Promise.resolve([])) },
  };

  await loadAgentComponentInvocationReadPage(
    db as unknown as Parameters<typeof loadAgentComponentInvocationReadPage>[0],
    {
      organizationId: ORGANIZATION_ID,
      kind: KIND,
      key: RAW_CASE_KEY,
      inventoryIds: options.inventoryIds,
    }
  );

  if (capture.findMany.length !== 1 || capture.groupBy.length !== 1) {
    throw new Error(
      `invocation read: expected one findMany and one groupBy, got ${capture.findMany.length} and ${capture.groupBy.length}`
    );
  }
  return capture;
}

function orClauses(args: CapturedArgs): Record<string, unknown>[] {
  const or = args.where?.OR;
  if (!Array.isArray(or)) {
    throw new Error(
      `invocation read: expected an OR predicate, got ${JSON.stringify(args.where)}`
    );
  }
  return or;
}

function fallbackArm(args: CapturedArgs): Record<string, unknown> {
  const arm = orClauses(args).find(
    (clause) => clause.agentComponentId === null
  );
  if (!arm) {
    throw new Error(
      `invocation read: no fallback arm in ${JSON.stringify(args.where)}`
    );
  }
  return arm;
}

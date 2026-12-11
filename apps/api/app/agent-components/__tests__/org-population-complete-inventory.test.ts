import { AGENT_COMPONENT_INVENTORY_CAP } from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  listByArtifactIds: vi.fn(),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: mocks.listByArtifactIds },
}));

import type { AgentComponentListResponse } from "@repo/api/src/types/agent-component";
import { agentComponentsService } from "../service";
import {
  buildPopulationDb,
  type InventoryFixture,
  makeInventoryRow,
  ORG_A,
} from "./org-population-fixtures";

const COMMAND_IDENTITIES = AGENT_COMPONENT_INVENTORY_CAP;

const SUBAGENT_KEY = "off-cap-reviewer";

const RECENT_SEEN_AT = new Date("2026-08-20T00:00:00.000Z");
const STALE_SEEN_AT = new Date("2026-02-01T00:00:00.000Z");

const FIXTURE_KINDS = ["command", "subagent"] as const;

const TOTAL_IDENTITIES = COMMAND_IDENTITIES + 1;

const PAGE_SIZE = 1000;

const PAGING_TEST_TIMEOUT_MS = 60_000;

const ORG_B = "org-bbbb-2222";
const FOREIGN_KEY = "other-orgs-secret-command";

describe("ISS-6891 — an above-cap inventory stays complete under every facet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
    installPopulation(overCapInventory());
  });

  it("surfaces the older subagent in All AND under its own kind filter", async () => {
    const all = await listAllPages();
    const filtered = await listAllPages(["subagent"]);

    expect({
      inAll: keysOf(all).has(SUBAGENT_KEY),
      inFiltered: keysOf(filtered).has(SUBAGENT_KEY),
    }).toEqual({ inAll: true, inFiltered: true });
  });

  it("reports the complete population as `total`, not a capped view of it", async () => {
    const all = await firstPage();

    expect(all.total).toBe(TOTAL_IDENTITIES);
    expect(all.total).toBeGreaterThan(AGENT_COMPONENT_INVENTORY_CAP);
  });

  it("keeps every filtered result a SUBSET of All", async () => {
    const allKeys = keysOf(await listAllPages());

    for (const kind of FIXTURE_KINDS) {
      for (const key of keysOf(await listAllPages([kind]))) {
        expect(allKeys).toContain(key);
      }
    }
  });

  it("never lets a narrower filter GROW a count, and never exceeds the parent", async () => {
    const all = await listAllPages();
    const allTotal = (await firstPage()).total;

    let perKindSum = 0;
    for (const kind of FIXTURE_KINDS) {
      const filteredTotal = (await firstPage([kind])).total;
      const withinAll = all.items.filter((item) => item.kind === kind).length;

      expect(filteredTotal).toBeLessThanOrEqual(withinAll);
      expect(filteredTotal).toBeLessThanOrEqual(allTotal);
      perKindSum += filteredTotal;
    }

    expect(perKindSum).toBe(allTotal);
  });

  it(
    "reaches the off-cap subagent by PAGING, not only by asking for one huge page",
    async () => {
      const pages: string[][] = [];
      for (let offset = 0; offset < TOTAL_IDENTITIES; offset += PAGE_SIZE) {
        const page = await agentComponentsService.listForOrg(ORG_A, {
          limit: PAGE_SIZE,
          offset,
        });
        pages.push(page.items.map(componentKeyOf));
      }

      expect(pages.flat()).toContain(SUBAGENT_KEY);
      expect(pages.flat()).toHaveLength(TOTAL_IDENTITIES);
    },
    PAGING_TEST_TIMEOUT_MS
  );

  it("reports `hasMore` against the complete population", async () => {
    const first = await agentComponentsService.listForOrg(ORG_A, {
      limit: PAGE_SIZE,
      offset: 0,
    });
    const last = await agentComponentsService.listForOrg(ORG_A, {
      limit: PAGE_SIZE,
      offset: TOTAL_IDENTITIES - 1,
    });

    expect(first.hasMore).toBe(true);
    expect(last.hasMore).toBe(false);
    expect(last.items).toHaveLength(1);
  });
});

describe("ISS-6891 — completeness never widens the ORG scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
    installPopulation([...overCapInventory(), foreignOrgRow()]);
  });

  it("excludes another org's component from the complete population", async () => {
    const all = await listAllPages();

    expect(keysOf(all)).not.toContain(FOREIGN_KEY);
    expect(all.items).toHaveLength(TOTAL_IDENTITIES);
  });
});

function componentKeyOf(item: { name: string }): string {
  return item.name;
}

function keysOf(response: AgentComponentListResponse): Set<string> {
  return new Set(response.items.map(componentKeyOf));
}

function firstPage(
  kinds?: readonly string[]
): Promise<AgentComponentListResponse> {
  return agentComponentsService.listForOrg(ORG_A, {
    limit: AGENT_COMPONENT_INVENTORY_CAP,
    offset: 0,
    ...(kinds ? { kinds: [...kinds] } : {}),
  });
}

async function listAllPages(
  kinds?: readonly string[]
): Promise<AgentComponentListResponse> {
  const pageSize = AGENT_COMPONENT_INVENTORY_CAP;
  const items: AgentComponentListResponse["items"] = [];
  let offset = 0;
  let total = 0;
  let hasMore = true;
  while (hasMore) {
    const page = await agentComponentsService.listForOrg(ORG_A, {
      limit: pageSize,
      offset,
      ...(kinds ? { kinds: [...kinds] } : {}),
    });
    items.push(...page.items);
    total = page.total;
    offset += pageSize;
    hasMore = page.items.length > 0 && page.hasMore === true;
  }
  return { items, total, hasMore: false };
}

function overCapInventory(): InventoryFixture[] {
  const rows: InventoryFixture[] = [];
  for (let index = 0; index < COMMAND_IDENTITIES; index++) {
    const key = `command-${index}`;
    rows.push(
      makeInventoryRow({
        id: `c-${key}`,
        componentKind: "command",
        componentKey: key,
        name: key,
        computeTargetId: `${ORG_A}-target-0`,
        lastSeenAt: RECENT_SEEN_AT,
      })
    );
  }
  rows.push(
    makeInventoryRow({
      id: `c-${SUBAGENT_KEY}`,
      componentKind: "subagent",
      componentKey: SUBAGENT_KEY,
      name: SUBAGENT_KEY,
      computeTargetId: `${ORG_A}-target-0`,
      lastSeenAt: STALE_SEEN_AT,
    })
  );
  return rows;
}

function foreignOrgRow(): InventoryFixture {
  return makeInventoryRow({
    id: `c-${FOREIGN_KEY}`,
    organizationId: ORG_B,
    componentKind: "command",
    componentKey: FOREIGN_KEY,
    name: FOREIGN_KEY,
    computeTargetId: `${ORG_B}-target-0`,
    lastSeenAt: RECENT_SEEN_AT,
  });
}

function installPopulation(inventory: InventoryFixture[]) {
  const built = buildPopulationDb({ inventory });
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(built.db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(built.db)
  );
  return built;
}

import {
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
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

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: mocks.listByArtifactIds },
}));

import {
  buildInventoryRow,
  buildServiceDb,
} from "@/__tests__/support/agent-components/service-db-double";
import {
  detailOrphanRowRead,
  type OrphanUsageShape,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import { rankingService } from "../ranking/service";
import { agentComponentsService } from "../service";

const ORG = "org-logical-session-count";
const INVOKED_AT = new Date("2026-11-01T00:00:00.000Z");

const TOOL_KEY = "add-comment-to-issue";
const TOOL_SESSIONS = ["s1", "s2", "s3", "s4", "s5", "s6", "copy-of-s1"];

const COPIED_SKILL_KEY = "copied-skill";
const COPIED_SKILL_SESSIONS = ["c1", "c2", "copy-of-c1", "copy-of-c2"];
const PLAIN_SKILL_KEY = "plain-skill";
const PLAIN_SKILL_SESSIONS = ["p1", "p2", "p3"];

const SESSION_COPIES = [
  { artifactId: "copy-of-s1", canonicalCopyId: "s1" },
  { artifactId: "copy-of-c1", canonicalCopyId: "c1" },
  { artifactId: "copy-of-c2", canonicalCopyId: "c2" },
];

const LIST = { limit: 200, offset: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listByArtifactIds.mockImplementation((_org: string, ids: string[]) =>
    Promise.resolve(ids.map((id) => ({ id }) as AgentSessionListItem))
  );
});

describe("ISS-13928 — session counts fold a session's copies", () => {
  it("counts the detail's Sessions card over the logical sessions its tab lists", async () => {
    installDb(usageOnlyRows());

    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      encodeComponentSlug("tool", TOOL_KEY, null)
    );

    expect(detail?.sessionsTab).toHaveLength(6);
    expect(detail?.sessionsTabTruncated).toBe(false);
    expect(detail?.sessions).toBe(6);
  });

  it("counts an inventory-backed component's detail card over logical sessions", async () => {
    installDb(
      [],
      [
        buildInventoryRow({
          id: "inv-tool",
          organizationId: ORG,
          componentKind: "tool",
          componentKey: TOOL_KEY,
          externalComponentId: `tool::${TOOL_KEY}`,
          name: TOOL_KEY,
          sessionUsages: TOOL_SESSIONS.map((agentSessionId) => ({
            agentSessionId,
            invocationCount: 1,
            lastInvokedAt: INVOKED_AT,
            session: { artifact: { organizationId: ORG } },
          })),
        }),
      ]
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      encodeComponentSlug("tool", TOOL_KEY, null)
    );

    expect(detail?.sessionsTab).toHaveLength(6);
    expect(detail?.sessions).toBe(6);
  });

  it("reports the same logical count on the list row and the leaderboard", async () => {
    installDb(usageOnlyRows());
    const list = await agentComponentsService.listForOrg(ORG, LIST);
    installDb(usageOnlyRows());
    const ranking = await rankingService.getRanking({
      organizationId: ORG,
      limit: 50,
    });

    expect(list.items.find((item) => item.name === TOOL_KEY)?.sessions).toBe(6);
    expect(ranking.items.find((item) => item.name === TOOL_KEY)?.sessions).toBe(
      6
    );
  });

  it("sorts the Sessions column by the logical count it displays", async () => {
    installDb(usageOnlyRows());

    const list = await agentComponentsService.listForOrg(ORG, {
      ...LIST,
      kinds: ["skill"],
      sortBy: AgentComponentSortKey.Sessions,
      sortDir: AgentComponentSortDir.Desc,
    });

    expect(list.items.map((item) => [item.name, item.sessions])).toEqual([
      [PLAIN_SKILL_KEY, 3],
      [COPIED_SKILL_KEY, 2],
    ]);
  });
});

function usageOnlyRows(): OrphanUsageShape[] {
  return [
    ...rowsFor("tool", TOOL_KEY, TOOL_SESSIONS),
    ...rowsFor("skill", COPIED_SKILL_KEY, COPIED_SKILL_SESSIONS),
    ...rowsFor("skill", PLAIN_SKILL_KEY, PLAIN_SKILL_SESSIONS),
  ];
}

function rowsFor(
  componentKind: string,
  componentKey: string,
  sessionIds: readonly string[]
): OrphanUsageShape[] {
  return sessionIds.map((agentSessionId) => ({
    agentSessionId,
    componentKind,
    componentKey,
    invocationCount: 1,
    firstInvokedAt: INVOKED_AT,
    lastInvokedAt: INVOKED_AT,
  }));
}

function installDb(
  usage: OrphanUsageShape[],
  inventory: Record<string, unknown>[] = []
) {
  const db = buildServiceDb(
    {
      agentComponent: { findMany: vi.fn().mockResolvedValue(inventory) },
      agentComponentSessionUsage: {
        findMany: vi.fn(
          (args?: { where?: Record<string, unknown>; take?: number }) =>
            Promise.resolve(detailOrphanRowRead(usage, args))
        ),
      },
      sessionDetail: {
        findMany: vi.fn(
          (args?: {
            where?: { canonicalCopyId?: unknown; organizationId?: string };
          }) =>
            Promise.resolve(
              args?.where?.canonicalCopyId && args.where.organizationId === ORG
                ? SESSION_COPIES
                : []
            )
        ),
      },
    },
    usage
  );
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
}

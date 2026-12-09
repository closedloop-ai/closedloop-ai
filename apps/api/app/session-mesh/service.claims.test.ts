import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type MeshDb,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";
import { sessionMeshService } from "./service";
import { parseClaimsCursor } from "./service/claims";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (
    await import(
      "@/__tests__/support/session-mesh/session-mesh-db.test-helpers"
    )
  ).meshWithDb(),
}));

const NOW = new Date("2026-10-29T20:00:00.000Z");
const LATER = new Date("2026-10-29T21:00:00.000Z");
const EARLIER = new Date("2026-10-29T19:00:00.000Z");
const ORG = "01a18935-0000-7000-8000-000000000001";
const OTHER_ORG = "01a18935-0000-7000-8000-000000000009";
const USER = "01a18935-0000-7000-8000-000000000002";
const OTHER_USER = "01a18935-0000-7000-8000-000000000003";
const AGENT = "claude:author";
const OTHER_AGENT = "claude:sibling";

type Row = Record<string, unknown>;

function matches(row: Row, where: Row, messages: Row[]): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") {
      return (condition as Row[]).some((branch) =>
        matches(row, branch, messages)
      );
    }
    if (key === "message") {
      const message = messages.find(
        (candidate) => candidate.id === row.messageId
      );
      return (
        Boolean(message) && matches(message as Row, condition as Row, messages)
      );
    }
    const value = row[key];
    if (
      condition &&
      typeof condition === "object" &&
      !(condition instanceof Date)
    ) {
      const operators = condition as {
        gt?: Date;
        lt?: Date | string;
        in?: unknown[];
      };
      if (operators.gt !== undefined) {
        return value instanceof Date && value > operators.gt;
      }
      if (operators.lt !== undefined) {
        return (value as Date | string) < operators.lt;
      }
      if (operators.in !== undefined) {
        return operators.in.includes(value);
      }
    }
    return condition instanceof Date && value instanceof Date
      ? value.getTime() === condition.getTime()
      : value === condition;
  });
}

function message(id: string, overrides: Row = {}): Row {
  return {
    id,
    organizationId: ORG,
    authorUserId: USER,
    authorAgentId: AGENT,
    kind: "claim",
    summary: `Reviewing ${id}`,
    expiresAt: LATER,
    createdAt: EARLIER,
    ...overrides,
  };
}

const OWN = "01a18935-0000-7000-8000-0000000000a1";
const OWN_EXPIRED = "01a18935-0000-7000-8000-0000000000a2";
const SIBLING = "01a18935-0000-7000-8000-0000000000a3";
const OTHER_USERS = "01a18935-0000-7000-8000-0000000000a4";
const OTHER_ORGS = "01a18935-0000-7000-8000-0000000000a5";
const DISCOVERY = "01a18935-0000-7000-8000-0000000000a6";

let db: MeshDb;
let messages: Row[];
let deliveries: Row[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db = resetMeshDb();
  messages = [
    message(OWN),
    message(OWN_EXPIRED, { expiresAt: EARLIER }),
    message(SIBLING, { authorAgentId: OTHER_AGENT }),
    message(OTHER_USERS, { authorUserId: OTHER_USER }),
    message(OTHER_ORGS, { organizationId: OTHER_ORG }),
    message(DISCOVERY, { kind: "discovery" }),
  ];
  deliveries = messages.flatMap((row) => [
    {
      id: `${row.id}-queued`,
      organizationId: row.organizationId,
      messageId: row.id,
      status: "queued",
    },
    {
      id: `${row.id}-read`,
      organizationId: row.organizationId,
      messageId: row.id,
      status: "acknowledged",
    },
  ]);
  db.sessionMeshMessage.findMany.mockImplementation(
    ({ where, take }: { where: Row; take?: number }) =>
      Promise.resolve(
        messages
          .filter((row) => matches(row, where, messages))
          .sort(newestFirst)
          .slice(0, take)
      )
  );
  db.sessionMeshMessage.updateMany.mockImplementation(
    ({ where, data }: { where: Row; data: Row }) => {
      const hit = messages.filter((row) => matches(row, where, messages));
      for (const row of hit) {
        Object.assign(row, data);
      }
      return Promise.resolve({ count: hit.length });
    }
  );
  db.sessionMeshDelivery.updateMany.mockImplementation(
    ({ where, data }: { where: Row; data: Row }) => {
      const hit = deliveries.filter((row) => matches(row, where, messages));
      for (const row of hit) {
        Object.assign(row, data);
      }
      return Promise.resolve({ count: hit.length });
    }
  );
});
afterEach(() => {
  vi.useRealTimers();
});

const author = { organizationId: ORG, userId: USER, agentId: AGENT };

describe("sessionMeshService.authoredClaims", () => {
  it("lists only this session's live claims in its organization", async () => {
    const { claims, nextCursor } =
      await sessionMeshService.authoredClaims(author);

    expect(claims.map((row) => row.id)).toEqual([OWN]);
    expect(nextCursor).toBeUndefined();
  });

  it("continues past a full page, so an older live claim is still reachable", async () => {
    const newer = Array.from({ length: 201 }, (_, index) =>
      message(`01a18935-0000-7000-8000-${String(index).padStart(12, "0")}`, {
        createdAt: new Date(EARLIER.getTime() + Math.min(index, 199) * 1000),
      })
    );
    messages.push(...newer);

    const first = await sessionMeshService.authoredClaims(author);
    expect(first.claims).toHaveLength(200);
    expect(first.nextCursor).toEqual(expect.any(String));
    const cursor = parseClaimsCursor(first.nextCursor ?? "");
    expect(cursor).not.toBeNull();

    const second = await sessionMeshService.authoredClaims({
      ...author,
      ...(cursor ? { cursor } : {}),
    });
    const seen = [...first.claims, ...second.claims].map((row) => row.id);
    expect(second.nextCursor).toBeUndefined();
    expect(new Set(seen).size).toBe(seen.length);
    expect(new Set(seen)).toEqual(
      new Set([OWN, ...newer.map((row) => row.id)])
    );
  });

  it("refuses a cursor that is not a claims cursor", () => {
    expect(parseClaimsCursor("not-a-cursor")).toBeNull();
    expect(parseClaimsCursor(`2026-10-29T20:00:00.000Z_${OWN}`)).toEqual({
      createdAt: NOW,
      id: OWN,
    });
  });
});

describe("sessionMeshService.withdrawClaims", () => {
  it("expires the session's own claim and its unread deliveries", async () => {
    const result = await sessionMeshService.withdrawClaims({
      ...author,
      messageIds: [OWN],
    });

    expect(result.count).toBe(1);
    expect(messages.find((row) => row.id === OWN)?.expiresAt).toEqual(NOW);
    expect(
      deliveries.filter((row) => row.messageId === OWN).map((row) => row.status)
    ).toEqual(["expired", "acknowledged"]);
    await expect(sessionMeshService.authoredClaims(author)).resolves.toEqual({
      claims: [],
    });
  });

  it("withdraws nothing another session, user or organization authored, or that is not a claim", async () => {
    const foreign = [SIBLING, OTHER_USERS, OTHER_ORGS, DISCOVERY, OWN_EXPIRED];

    const result = await sessionMeshService.withdrawClaims({
      ...author,
      messageIds: foreign,
    });

    expect(result.count).toBe(0);
    for (const id of foreign) {
      expect(
        deliveries
          .filter((row) => row.messageId === id)
          .map((row) => row.status)
      ).toEqual(["queued", "acknowledged"]);
    }
    expect(messages.find((row) => row.id === SIBLING)?.expiresAt).toEqual(
      LATER
    );
  });
});

function newestFirst(left: Row, right: Row): number {
  const byTime =
    (right.createdAt as Date).getTime() - (left.createdAt as Date).getTime();
  return byTime === 0
    ? String(right.id).localeCompare(String(left.id))
    : byTime;
}

import { Prisma } from "@repo/database";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type MeshDb,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";
import { isMeshInboxCursor, readInboxPage } from "./inbox";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (
    await import(
      "@/__tests__/support/session-mesh/session-mesh-db.test-helpers"
    )
  ).meshWithDb(),
}));

const NOW = new Date("2026-09-25T12:00:00.000Z");
const ORG = "0199a1b2-0000-7000-8000-000000000001";
const USER = "0199a1b2-0000-7000-8000-000000000002";
const EXPLICIT = { relevance: { path: ["explicit"], equals: true } };
const id = (index: number) =>
  `0199a1b2-0000-7000-8000-${String(index).padStart(12, "0")}`;

type Where = {
  relevance?: unknown;
  OR?: unknown;
  id?: { gt: string };
};

let db: MeshDb;

function arrangeInbox(direct: string[], routed: string[]) {
  db.sessionMeshDelivery.findMany.mockImplementation(
    ({ where, take }: { where: Where; take: number }) => {
      const part = where.relevance ? direct : routed;
      const after = where.id?.gt;
      return Promise.resolve(
        part
          .filter((rowId) => after === undefined || rowId > after)
          .slice(0, take)
          .map((rowId) => ({ id: rowId }))
      );
    }
  );
}

function read(cursor?: string) {
  return readInboxPage({
    organizationId: ORG,
    userId: USER,
    agentId: "agent-1",
    cursor,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db = resetMeshDb();
  db.sessionMeshSubscription.findMany.mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("readInboxPage (ISS-14107)", () => {
  it("AC-29 returns messages addressed by name before relevance-routed ones, whatever their age", async () => {
    arrangeInbox([id(50), id(60)], [id(1), id(2)]);

    const page = await read();

    expect(page).toEqual({
      messages: [{ id: id(50) }, { id: id(60) }, { id: id(1) }, { id: id(2) }],
    });
  });

  it("AC-26 reads named deliveries with no mute filter, and routed ones only from repositories the user has not muted", async () => {
    db.sessionMeshSubscription.findMany.mockResolvedValue([
      { repository: "muted/one" },
      { repository: "muted/two" },
    ]);
    arrangeInbox([], []);

    await read();

    const pending = {
      organizationId: ORG,
      recipientUserId: USER,
      recipientAgentId: "agent-1",
      status: { in: ["queued", "attempted"] },
    };
    expect(db.sessionMeshSubscription.findMany).toHaveBeenCalledWith({
      where: { organizationId: ORG, userId: USER, muted: true },
      select: { repository: true },
    });
    expect(
      db.sessionMeshDelivery.findMany.mock.calls.map((call) => call[0])
    ).toEqual([
      {
        where: { ...pending, message: { expiresAt: { gt: NOW } }, ...EXPLICIT },
        include: { message: { omit: { authorIdentity: true } } },
        orderBy: { id: "asc" },
        take: 201,
      },
      {
        where: {
          ...pending,
          OR: [
            { relevance: { path: ["explicit"], equals: Prisma.AnyNull } },
            { relevance: { path: ["explicit"], equals: false } },
          ],
          message: {
            expiresAt: { gt: NOW },
            repository: { notIn: ["muted/one", "muted/two"] },
          },
        },
        include: { message: { omit: { authorIdentity: true } } },
        orderBy: { id: "asc" },
        take: 201,
      },
    ]);
  });

  it("AC-8 pages through more than 200 named deliveries, then the routed ones, without repeating or dropping a row", async () => {
    const direct = Array.from({ length: 250 }, (_, index) => id(1000 + index));
    const routed = Array.from({ length: 160 }, (_, index) => id(index));
    arrangeInbox(direct, routed);

    const first = await read();
    const second = await read(first.nextCursor);
    const third = await read(second.nextCursor);

    expect(first.messages).toHaveLength(200);
    expect(first.nextCursor).toBe(`d:${id(1199)}`);
    expect(second.messages).toHaveLength(200);
    expect(second.nextCursor).toBe(`r:${id(149)}`);
    expect(third.nextCursor).toBeUndefined();
    expect(
      [...first.messages, ...second.messages, ...third.messages].map(
        (row) => row.id
      )
    ).toEqual([...direct, ...routed]);
  });

  it("AC-8 names a routed cursor when the routed part is what overflows the first page", async () => {
    const routed = Array.from({ length: 201 }, (_, index) => id(index));
    arrangeInbox([id(900)], routed);

    const first = await read();
    const second = await read(first.nextCursor);

    expect(first.messages).toHaveLength(200);
    expect(first.nextCursor).toBe(`r:${id(198)}`);
    expect(second).toEqual({ messages: [{ id: id(199) }, { id: id(200) }] });
  });

  it("AC-8 names no next cursor on the last inbox page", async () => {
    arrangeInbox([], [id(1)]);

    await expect(read()).resolves.toEqual({ messages: [{ id: id(1) }] });
  });

  it("recognizes only the cursors it issues", () => {
    expect(isMeshInboxCursor(`d:${id(1)}`)).toBe(true);
    expect(isMeshInboxCursor(`r:${id(1)}`)).toBe(true);
    expect(isMeshInboxCursor(id(1))).toBe(false);
    expect(isMeshInboxCursor(`x:${id(1)}`)).toBe(false);
    expect(isMeshInboxCursor("d:not-a-uuid")).toBe(false);
  });
});

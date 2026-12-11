import {
  AuditAction,
  AuditActorType,
  AuditObjectType,
} from "@repo/api/src/types/audit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockOutboxCreate,
  mockOutboxCreateMany,
  mockOutboxFindMany,
  mockOutboxUpdateMany,
  mockAppendClaimingOutbox,
  mockWaitUntil,
  mockLogFlush,
} = vi.hoisted(() => ({
  mockOutboxCreate: vi.fn(),
  mockOutboxCreateMany: vi.fn(),
  mockOutboxFindMany: vi.fn(),
  mockOutboxUpdateMany: vi.fn(),
  mockAppendClaimingOutbox: vi.fn(),
  mockWaitUntil: vi.fn(),
  mockLogFlush: vi.fn(),
}));

vi.mock("@vercel/functions", () => ({
  waitUntil: mockWaitUntil,
}));

vi.mock("@repo/database", () => {
  const db = {
    auditOutbox: {
      create: mockOutboxCreate,
      createMany: mockOutboxCreateMany,
      findMany: mockOutboxFindMany,
      updateMany: mockOutboxUpdateMany,
    },
  };
  return {
    withDb: (fn: (client: typeof db) => unknown) => fn(db),
    Prisma: {},
  };
});

vi.mock("../audit-ledger-service", () => ({
  auditLedgerService: { appendClaimingOutbox: mockAppendClaimingOutbox },
}));

const logError = vi.hoisted(() => vi.fn());

vi.mock("@repo/observability/log", () => ({
  log: {
    error: logError,
    flush: mockLogFlush,
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import {
  AUDIT_OUTBOX_ENQUEUE_FAILED_EVENT,
  clearAuditOutboxEnqueueFailureThrottle,
} from "@/lib/observability/audit-outbox-enqueue-telemetry";
import {
  dispatchAuditEvent,
  dispatchAuditEvents,
  drainAuditOutbox,
  emitAuditEvent,
  emitAuditEvents,
  MAX_DRAIN_ATTEMPTS,
  systemAuditActor,
  userAuditActor,
} from "../audit-emit-service";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";

function pendingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: `outbox-${Math.random().toString(16).slice(2)}`,
    organizationId: ORG_ID,
    action: AuditAction.DocumentStatusChanged,
    actorType: AuditActorType.User,
    actorId: USER_ID,
    objectType: AuditObjectType.Document,
    objectId: "doc-1",
    detail: { to: "APPROVED" },
    attempts: 0,
    ...overrides,
  };
}

describe("audit emit actor helpers", () => {
  it("attributes an authenticated request to a user actor", () => {
    expect(userAuditActor(USER_ID)).toEqual({
      actorType: AuditActorType.User,
      actorId: USER_ID,
    });
  });

  it("attributes an unattributed internal path to a system actor", () => {
    expect(systemAuditActor()).toEqual({
      actorType: AuditActorType.System,
      actorId: null,
    });
  });
});

describe("emitAuditEvent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLogFlush.mockResolvedValue(undefined);
  });

  it("writes one outbox row with the correct action/object/actor", async () => {
    mockOutboxCreate.mockResolvedValue({ id: "outbox-1" });

    await emitAuditEvent({
      organizationId: ORG_ID,
      actor: userAuditActor(USER_ID),
      action: AuditAction.ApiKeyMinted,
      objectType: AuditObjectType.ApiKey,
      objectId: "key-1",
      detail: { name: "ci" },
    });

    expect(mockOutboxCreate).toHaveBeenCalledTimes(1);
    expect(mockOutboxCreate.mock.calls[0][0]).toEqual({
      data: {
        organizationId: ORG_ID,
        action: AuditAction.ApiKeyMinted,
        actorType: AuditActorType.User,
        actorId: USER_ID,
        objectType: AuditObjectType.ApiKey,
        objectId: "key-1",
        detail: { name: "ci" },
      },
    });
  });

  it("defaults missing detail to an empty object", async () => {
    mockOutboxCreate.mockResolvedValue({ id: "outbox-2" });

    await emitAuditEvent({
      organizationId: ORG_ID,
      actor: systemAuditActor(),
      action: AuditAction.ApiKeyRevoked,
      objectType: AuditObjectType.ApiKey,
      objectId: "key-2",
    });

    expect(mockOutboxCreate.mock.calls[0][0].data.detail).toEqual({});
  });

  it("dispatchAuditEvent keeps enqueue and flush in one deferred lifetime", async () => {
    const settled: string[] = [];
    mockOutboxCreate.mockImplementation(() => {
      settled.push("enqueue");
      return Promise.resolve({ id: "outbox-3" });
    });
    mockLogFlush.mockImplementation(() => {
      settled.push("flush");
      return Promise.resolve();
    });

    const returned = dispatchAuditEvent({
      organizationId: ORG_ID,
      actor: userAuditActor(USER_ID),
      action: AuditAction.DocumentStatusChanged,
      objectType: AuditObjectType.Document,
      objectId: "doc-3",
      detail: { to: "APPROVED" },
    });

    expect(returned).toBeUndefined();
    expect(mockWaitUntil).toHaveBeenCalledTimes(1);
    const deferred = mockWaitUntil.mock.calls[0][0];
    expect(deferred).toBeInstanceOf(Promise);
    await deferred;
    expect(settled).toEqual(["enqueue", "flush"]);
    expect(mockLogFlush).toHaveBeenCalledTimes(1);
  });

  it("FAILURE ISOLATION: a thrown outbox insert never rejects to the caller", async () => {
    mockOutboxCreate.mockRejectedValue(new Error("db down"));

    await expect(
      emitAuditEvent({
        organizationId: ORG_ID,
        actor: userAuditActor(USER_ID),
        action: AuditAction.DocumentStatusChanged,
        objectType: AuditObjectType.Document,
        objectId: "doc-9",
        detail: { to: "APPROVED" },
      })
    ).resolves.toBeUndefined();
  });

  it("reports a dropped enqueue on the monitored event name", async () => {
    clearAuditOutboxEnqueueFailureThrottle();
    mockOutboxCreate.mockRejectedValue(new Error("db down"));

    await emitAuditEvent({
      organizationId: ORG_ID,
      actor: userAuditActor(USER_ID),
      action: AuditAction.ProjectStatusChanged,
      objectType: AuditObjectType.Project,
      objectId: "project-9",
    });

    expect(logError).toHaveBeenCalledWith(
      AUDIT_OUTBOX_ENQUEUE_FAILED_EVENT,
      expect.objectContaining({
        organizationId: ORG_ID,
        action: AuditAction.ProjectStatusChanged,
        occurrences: 1,
      })
    );
  });
});

describe("emitAuditEvents (bulk)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLogFlush.mockResolvedValue(undefined);
  });

  it("enqueues MANY events in a SINGLE bulk createMany (bounded fan-out)", async () => {
    mockOutboxCreateMany.mockResolvedValue({ count: 3 });

    await emitAuditEvents([
      {
        organizationId: ORG_ID,
        actor: userAuditActor(USER_ID),
        action: AuditAction.DocumentStatusChanged,
        objectType: AuditObjectType.Document,
        objectId: "doc-a",
        detail: { to: "APPROVED", batch: true },
      },
      {
        organizationId: ORG_ID,
        actor: userAuditActor(USER_ID),
        action: AuditAction.DocumentStatusChanged,
        objectType: AuditObjectType.Document,
        objectId: "doc-b",
        detail: { to: "APPROVED", batch: true },
      },
      {
        organizationId: ORG_ID,
        actor: systemAuditActor(),
        action: AuditAction.DocumentStatusChanged,
        objectType: AuditObjectType.Document,
        objectId: "doc-c",
      },
    ]);

    expect(mockOutboxCreateMany).toHaveBeenCalledTimes(1);
    expect(mockOutboxCreate).not.toHaveBeenCalled();
    const rows = mockOutboxCreateMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      organizationId: ORG_ID,
      action: AuditAction.DocumentStatusChanged,
      actorType: AuditActorType.User,
      actorId: USER_ID,
      objectType: AuditObjectType.Document,
      objectId: "doc-a",
      detail: { to: "APPROVED", batch: true },
    });
    expect(rows[2].detail).toEqual({});
  });

  it("is a no-op for an empty batch (no DB write)", async () => {
    await emitAuditEvents([]);
    expect(mockOutboxCreateMany).not.toHaveBeenCalled();
  });

  it("FAILURE ISOLATION: a thrown bulk insert never rejects to the caller", async () => {
    mockOutboxCreateMany.mockRejectedValue(new Error("db down"));

    await expect(
      emitAuditEvents([
        {
          organizationId: ORG_ID,
          actor: userAuditActor(USER_ID),
          action: AuditAction.DocumentStatusChanged,
          objectType: AuditObjectType.Document,
          objectId: "doc-x",
        },
      ])
    ).resolves.toBeUndefined();
  });

  it("reports each action's lost-entry count for a mixed bulk enqueue", async () => {
    clearAuditOutboxEnqueueFailureThrottle();
    mockOutboxCreateMany.mockRejectedValue(new Error("db down"));

    await emitAuditEvents([
      {
        organizationId: ORG_ID,
        actor: userAuditActor(USER_ID),
        action: AuditAction.ProjectStatusChanged,
        objectType: AuditObjectType.Project,
        objectId: "project-a",
      },
      {
        organizationId: ORG_ID,
        actor: userAuditActor(USER_ID),
        action: AuditAction.ProjectStatusChanged,
        objectType: AuditObjectType.Project,
        objectId: "project-b",
      },
      {
        organizationId: ORG_ID,
        actor: userAuditActor(USER_ID),
        action: AuditAction.ProjectPriorityChanged,
        objectType: AuditObjectType.Project,
        objectId: "project-a",
      },
    ]);

    expect(logError).toHaveBeenCalledTimes(2);
    expect(logError).toHaveBeenNthCalledWith(
      1,
      AUDIT_OUTBOX_ENQUEUE_FAILED_EVENT,
      expect.objectContaining({
        organizationId: ORG_ID,
        action: AuditAction.ProjectStatusChanged,
        count: 2,
        occurrences: 2,
      })
    );
    expect(logError).toHaveBeenNthCalledWith(
      2,
      AUDIT_OUTBOX_ENQUEUE_FAILED_EVENT,
      expect.objectContaining({
        organizationId: ORG_ID,
        action: AuditAction.ProjectPriorityChanged,
        count: 1,
        occurrences: 1,
      })
    );
  });

  it("dispatchAuditEvents keeps bulk enqueue and flush in one deferred lifetime", async () => {
    const settled: string[] = [];
    mockOutboxCreateMany.mockImplementation(() => {
      settled.push("enqueue-many");
      return Promise.resolve({ count: 1 });
    });
    mockLogFlush.mockImplementation(() => {
      settled.push("flush");
      return Promise.resolve();
    });

    const returned = dispatchAuditEvents([
      {
        organizationId: ORG_ID,
        actor: userAuditActor(USER_ID),
        action: AuditAction.DocumentStatusChanged,
        objectType: AuditObjectType.Document,
        objectId: "doc-y",
      },
    ]);

    expect(returned).toBeUndefined();
    expect(mockWaitUntil).toHaveBeenCalledTimes(1);
    const deferred = mockWaitUntil.mock.calls[0][0];
    expect(deferred).toBeInstanceOf(Promise);
    await deferred;
    expect(settled).toEqual(["enqueue-many", "flush"]);
    expect(mockLogFlush).toHaveBeenCalledTimes(1);
  });
});

describe("drainAuditOutbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOutboxUpdateMany.mockResolvedValue({ count: 1 });
  });

  it("claims+appends each pending row atomically (idempotent re-drain)", async () => {
    const rows = [pendingRow({ id: "a" }), pendingRow({ id: "b" })];
    mockOutboxFindMany.mockResolvedValue(rows);
    mockAppendClaimingOutbox.mockResolvedValue({
      claimed: true,
      head: { seq: "1", hash: "h" },
    });

    const summary = await drainAuditOutbox();

    expect(summary).toEqual({
      claimed: 2,
      appended: 2,
      skipped: 0,
      failed: 0,
      remaining: 0,
    });
    expect(mockAppendClaimingOutbox).toHaveBeenCalledTimes(2);
    expect(mockAppendClaimingOutbox.mock.calls[0][0]).toBe("a");
    expect(mockAppendClaimingOutbox.mock.calls[0][1]).toMatchObject({
      organizationId: ORG_ID,
      action: AuditAction.DocumentStatusChanged,
      actorType: AuditActorType.User,
      objectType: AuditObjectType.Document,
    });
    expect(mockAppendClaimingOutbox.mock.calls[0][2]).toBe(MAX_DRAIN_ATTEMPTS);
    expect(mockOutboxUpdateMany).not.toHaveBeenCalled();
  });

  it("parks poison rows: the drain batch excludes rows past the max-attempts cap", async () => {
    mockOutboxFindMany.mockResolvedValue([]);

    await drainAuditOutbox();

    expect(mockOutboxFindMany).toHaveBeenCalledTimes(1);
    expect(mockOutboxFindMany.mock.calls[0][0]).toMatchObject({
      where: { attempts: { lt: MAX_DRAIN_ATTEMPTS } },
      orderBy: { createdAt: "asc" },
    });
  });

  it("re-draining an empty outbox appends nothing", async () => {
    mockOutboxFindMany.mockResolvedValue([]);

    const summary = await drainAuditOutbox();

    expect(summary).toEqual({
      claimed: 0,
      appended: 0,
      skipped: 0,
      failed: 0,
      remaining: 0,
    });
    expect(mockAppendClaimingOutbox).not.toHaveBeenCalled();
  });

  it("counts a row another drain already claimed as skipped, not appended", async () => {
    const rows = [pendingRow({ id: "taken" }), pendingRow({ id: "mine" })];
    mockOutboxFindMany.mockResolvedValue(rows);
    mockAppendClaimingOutbox
      .mockResolvedValueOnce({ claimed: false })
      .mockResolvedValueOnce({ claimed: true, head: { seq: "5", hash: "h" } });

    const summary = await drainAuditOutbox();

    expect(summary).toEqual({
      claimed: 2,
      appended: 1,
      skipped: 1,
      failed: 0,
      remaining: 0,
    });
    expect(mockOutboxUpdateMany).not.toHaveBeenCalled();
  });

  it("a poison row does not abort the pass; it bumps attempts and continues", async () => {
    const rows = [pendingRow({ id: "poison" }), pendingRow({ id: "good" })];
    mockOutboxFindMany.mockResolvedValue(rows);
    mockAppendClaimingOutbox
      .mockRejectedValueOnce(new Error("append failed"))
      .mockResolvedValueOnce({ claimed: true, head: { seq: "1", hash: "h" } });

    const summary = await drainAuditOutbox();

    expect(summary).toEqual({
      claimed: 2,
      appended: 1,
      skipped: 0,
      failed: 1,
      remaining: 0,
    });
    expect(mockOutboxUpdateMany).toHaveBeenCalledTimes(1);
    expect(mockOutboxUpdateMany.mock.calls[0][0]).toMatchObject({
      where: { id: "poison", attempts: { lt: MAX_DRAIN_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
  });

  it("stops claiming new rows once the pass budget is spent, leaving the rest for the next pass", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-27T00:00:00.000Z"));
    try {
      const rows = [
        pendingRow({ id: "r1" }),
        pendingRow({ id: "r2" }),
        pendingRow({ id: "r3" }),
      ];
      mockOutboxFindMany.mockResolvedValue(rows);
      const passBudgetMs = 60_000;
      mockAppendClaimingOutbox.mockImplementation(() => {
        vi.setSystemTime(Date.now() + passBudgetMs);
        return Promise.resolve({
          claimed: true,
          head: { seq: "1", hash: "h" },
        });
      });

      const summary = await drainAuditOutbox(rows.length, passBudgetMs);

      expect(summary).toEqual({
        claimed: 3,
        appended: 1,
        skipped: 0,
        failed: 0,
        remaining: 2,
      });
      expect(mockAppendClaimingOutbox).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

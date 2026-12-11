import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
} from "@repo/api/src/types/artifact-activity";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

vi.mock("@repo/database", () => {
  const withDbFn = vi.fn();
  return {
    Prisma: { JsonNull: "JsonNull", DbNull: "DbNull" },
    withDb: Object.assign(withDbFn, { tx: vi.fn() }),
  };
});

import { Prisma, withDb } from "@repo/database";
import { POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import {
  ACTIVITY_EVENT_WRITE_CHUNK_SIZE,
  artifactActivityService,
  BIND_PARAMETERS_PER_ACTIVITY_EVENT_ROW,
} from "../artifact-activity-service";

const mockWithDb = withDb as unknown as Mock;
const mockWithDbTx = withDb.tx as unknown as Mock;

const ORG_ID = "org-1";
const UNDO_OF_TRANSACTION_ID = "11111111-1111-4111-8111-111111111111";
const PRISMA_CLIENT_FILLED_BINDS_PER_ROW = 2;
const ARTIFACT_ID = "artifact-1";
const USER_ID = "user-1";

type Row = {
  id: string;
  organizationId: string;
  artifactId: string;
  actorType: string;
  actorId: string | null;
  action: string;
  before: unknown;
  after: unknown;
  createdAt: Date;
};

function makeRow(overrides: Partial<Row> = {}): Row {
  return {
    id: "event-1",
    organizationId: ORG_ID,
    artifactId: ARTIFACT_ID,
    actorType: ArtifactActivityActorType.User,
    actorId: USER_ID,
    action: ArtifactActivityAction.StatusChange,
    before: "DRAFT",
    after: "IN_REVIEW",
    createdAt: new Date("2026-07-22T00:00:00.000Z"),
    ...overrides,
  };
}

function mockCreate(
  row: Row,
  { ownedArtifact = true }: { ownedArtifact?: boolean } = {}
) {
  const create = vi.fn().mockResolvedValue(row);
  const findFirst = vi
    .fn()
    .mockResolvedValue(ownedArtifact ? { id: row.artifactId } : null);
  mockWithDbTx.mockImplementationOnce((fn: (tx: unknown) => unknown) =>
    fn({ artifact: { findFirst }, artifactActivityEvent: { create } })
  );
  return { create, findFirst };
}

function mockFindMany(rows: Row[]) {
  const findMany = vi.fn().mockResolvedValue(rows);
  mockWithDb.mockImplementationOnce((fn: (db: unknown) => unknown) =>
    fn({ artifactActivityEvent: { findMany } })
  );
  return findMany;
}

function mockBatchCreate(ownedIds: string[]) {
  const artifactFindMany = vi
    .fn()
    .mockResolvedValue(ownedIds.map((id) => ({ id })));
  const createMany = vi.fn(({ data }: { data: unknown[] }) =>
    Promise.resolve({ count: data.length })
  );
  mockWithDbTx.mockImplementationOnce((fn: (tx: unknown) => unknown) =>
    fn({
      artifact: { findMany: artifactFindMany },
      artifactActivityEvent: { createMany },
    })
  );
  return { artifactFindMany, createMany };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockWithDb.mockReset();
  mockWithDbTx.mockReset();
});

describe("artifactActivityService.recordActivityEvent", () => {
  it("persists an org-scoped row and maps it to the shared DTO", async () => {
    const { create, findFirst } = mockCreate(makeRow());

    const event = await artifactActivityService.recordActivityEvent({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
      actorType: ArtifactActivityActorType.User,
      actorId: USER_ID,
      action: ArtifactActivityAction.StatusChange,
      before: "DRAFT",
      after: "IN_REVIEW",
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst.mock.calls[0][0].where).toEqual({
      id: ARTIFACT_ID,
      organizationId: ORG_ID,
    });
    const data = create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
      actorType: "user",
      actorId: USER_ID,
      action: "status_change",
      before: "DRAFT",
      after: "IN_REVIEW",
    });

    expect(event).toEqual({
      id: "event-1",
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
      actorType: "user",
      actorId: USER_ID,
      action: "status_change",
      before: "DRAFT",
      after: "IN_REVIEW",
      createdAt: new Date("2026-07-22T00:00:00.000Z"),
    });
  });

  it("writes SQL NULL (DbNull) for an omitted before on a creation event", async () => {
    const { create } = mockCreate(
      makeRow({
        action: ArtifactActivityAction.Creation,
        actorId: null,
        actorType: ArtifactActivityActorType.System,
        before: null,
        after: { name: "New PRD" },
      })
    );

    await artifactActivityService.recordActivityEvent({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
      actorType: ArtifactActivityActorType.System,
      action: ArtifactActivityAction.Creation,
      after: { name: "New PRD" },
    });

    const data = create.mock.calls[0][0].data;
    expect(data.before).toBe(Prisma.DbNull);
    expect(data.actorId).toBeNull();
    expect(data.after).toEqual({ name: "New PRD" });
  });

  it("writes JSON null (JsonNull) for an explicit null after (cleared field)", async () => {
    const { create } = mockCreate(
      makeRow({
        action: ArtifactActivityAction.Assignment,
        before: "user-9",
        after: null,
      })
    );

    await artifactActivityService.recordActivityEvent({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
      actorType: ArtifactActivityActorType.User,
      actorId: USER_ID,
      action: ArtifactActivityAction.Assignment,
      before: "user-9",
      after: null,
    });

    const data = create.mock.calls[0][0].data;
    expect(data.after).toBe(Prisma.JsonNull);
  });

  it("rejects an out-of-vocabulary action before touching the DB", async () => {
    await expect(
      artifactActivityService.recordActivityEvent({
        organizationId: ORG_ID,
        artifactId: ARTIFACT_ID,
        actorType: ArtifactActivityActorType.User,
        actorId: USER_ID,
        // @ts-expect-error — invalid action value must be rejected by Zod.
        action: "deleted",
      })
    ).rejects.toThrow();
    expect(mockWithDbTx).not.toHaveBeenCalled();
  });

  it("rejects an out-of-vocabulary actorType before touching the DB", async () => {
    await expect(
      artifactActivityService.recordActivityEvent({
        organizationId: ORG_ID,
        artifactId: ARTIFACT_ID,
        // @ts-expect-error — invalid actorType value must be rejected by Zod.
        actorType: "robot",
        action: ArtifactActivityAction.Creation,
      })
    ).rejects.toThrow();
    expect(mockWithDbTx).not.toHaveBeenCalled();
  });

  it("rejects a missing artifactId before touching the DB", async () => {
    await expect(
      artifactActivityService.recordActivityEvent({
        organizationId: ORG_ID,
        artifactId: "",
        actorType: ArtifactActivityActorType.System,
        action: ArtifactActivityAction.Creation,
      })
    ).rejects.toThrow();
    expect(mockWithDbTx).not.toHaveBeenCalled();
  });

  it("rejects an artifact that does not belong to the caller's organization", async () => {
    const { create, findFirst } = mockCreate(makeRow(), {
      ownedArtifact: false,
    });

    await expect(
      artifactActivityService.recordActivityEvent({
        organizationId: ORG_ID,
        artifactId: ARTIFACT_ID,
        actorType: ArtifactActivityActorType.User,
        actorId: USER_ID,
        action: ArtifactActivityAction.StatusChange,
        before: "DRAFT",
        after: "IN_REVIEW",
      })
    ).rejects.toThrow();

    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  });
});

describe("artifactActivityService.recordActivityEvents (batch)", () => {
  it("inserts the whole batch with ONE createMany inside ONE transaction (bounded fan-out)", async () => {
    const { artifactFindMany, createMany } = mockBatchCreate(["a1", "a2"]);

    const inserted = await artifactActivityService.recordActivityEvents({
      organizationId: ORG_ID,
      events: [
        {
          artifactId: "a1",
          actorType: ArtifactActivityActorType.User,
          actorId: USER_ID,
          action: ArtifactActivityAction.StatusChange,
          before: "DRAFT",
          after: "APPROVED",
        },
        {
          artifactId: "a2",
          actorType: ArtifactActivityActorType.User,
          actorId: USER_ID,
          action: ArtifactActivityAction.StatusChange,
          before: "IN_REVIEW",
          after: "APPROVED",
        },
      ],
    });

    expect(mockWithDbTx).toHaveBeenCalledTimes(1);
    expect(artifactFindMany).toHaveBeenCalledTimes(1);
    expect(artifactFindMany.mock.calls[0][0].where).toEqual({
      id: { in: ["a1", "a2"] },
      organizationId: ORG_ID,
    });
    expect(createMany).toHaveBeenCalledTimes(1);
    expect(createMany.mock.calls[0][0].data).toHaveLength(2);
    expect(createMany.mock.calls[0][0].data[0]).toMatchObject({
      organizationId: ORG_ID,
      artifactId: "a1",
      actorType: "user",
      action: "status_change",
      before: "DRAFT",
      after: "APPROVED",
    });
    expect(inserted).toBe(2);
  });

  it("slices a batch past the bind ceiling into per-slice findMany + createMany inside ONE transaction", async () => {
    const total = ACTIVITY_EVENT_WRITE_CHUNK_SIZE * 2 + 1;
    const ids = Array.from({ length: total }, (_, i) => `a${i}`);
    const { artifactFindMany, createMany } = mockBatchCreate(ids);

    const inserted = await artifactActivityService.recordActivityEvents({
      organizationId: ORG_ID,
      events: ids.map((artifactId) => ({
        artifactId,
        actorType: ArtifactActivityActorType.User,
        actorId: USER_ID,
        action: ArtifactActivityAction.FieldChange,
        before: { field: "projectId", value: "p-old" },
        after: { field: "projectId", value: "p-new" },
      })),
    });

    expect(mockWithDbTx).toHaveBeenCalledTimes(1);
    expect(createMany).toHaveBeenCalledTimes(3);
    expect(artifactFindMany).toHaveBeenCalledTimes(3);
    const sizes = createMany.mock.calls.map((call) => call[0].data.length);
    expect(sizes).toEqual([
      ACTIVITY_EVENT_WRITE_CHUNK_SIZE,
      ACTIVITY_EVENT_WRITE_CHUNK_SIZE,
      1,
    ]);
    for (const call of artifactFindMany.mock.calls) {
      expect(call[0].where.id.in.length).toBeLessThanOrEqual(
        ACTIVITY_EVENT_WRITE_CHUNK_SIZE
      );
    }
    expect(
      createMany.mock.calls.flatMap((call) =>
        (call[0].data as Array<{ artifactId: string }>).map(
          (row) => row.artifactId
        )
      )
    ).toEqual(ids);
    expect(inserted).toBe(total);
  });

  it("pins the bind width one row actually costs against the budget the chunk is sized on", async () => {
    const { createMany } = mockBatchCreate(["a1"]);

    await artifactActivityService.recordActivityEvents({
      organizationId: ORG_ID,
      transactionId: "txn-1",
      undoOfTransactionId: UNDO_OF_TRANSACTION_ID,
      events: [
        {
          artifactId: "a1",
          actorType: ArtifactActivityActorType.User,
          actorId: USER_ID,
          action: ArtifactActivityAction.StatusChange,
          before: "DRAFT",
          after: "APPROVED",
        },
      ],
    });

    const row = createMany.mock.calls[0][0].data[0] as Record<string, unknown>;
    const bindsPerRow =
      Object.keys(row).length + PRISMA_CLIENT_FILLED_BINDS_PER_ROW;

    expect(bindsPerRow).toBe(BIND_PARAMETERS_PER_ACTIVITY_EVENT_ROW);
    expect(ACTIVITY_EVENT_WRITE_CHUNK_SIZE * bindsPerRow).toBeLessThanOrEqual(
      POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS
    );
  });

  it("TENANT GUARD: drops events whose artifact does not belong to the org", async () => {
    const { createMany } = mockBatchCreate(["a1"]);

    const inserted = await artifactActivityService.recordActivityEvents({
      organizationId: ORG_ID,
      events: [
        {
          artifactId: "a1",
          actorType: ArtifactActivityActorType.User,
          actorId: USER_ID,
          action: ArtifactActivityAction.StatusChange,
          before: "DRAFT",
          after: "APPROVED",
        },
        {
          artifactId: "a2",
          actorType: ArtifactActivityActorType.User,
          actorId: USER_ID,
          action: ArtifactActivityAction.StatusChange,
          before: "DRAFT",
          after: "APPROVED",
        },
      ],
    });

    const data = createMany.mock.calls[0][0].data as Array<{
      artifactId: string;
    }>;
    expect(data.map((d) => d.artifactId)).toEqual(["a1"]);
    expect(inserted).toBe(1);
  });

  it("does not open a transaction for an empty batch", async () => {
    const inserted = await artifactActivityService.recordActivityEvents({
      organizationId: ORG_ID,
      events: [],
    });
    expect(inserted).toBe(0);
    expect(mockWithDbTx).not.toHaveBeenCalled();
  });

  it("inserts nothing when none of the artifacts belong to the org", async () => {
    const { createMany } = mockBatchCreate([]);

    const inserted = await artifactActivityService.recordActivityEvents({
      organizationId: ORG_ID,
      events: [
        {
          artifactId: "a1",
          actorType: ArtifactActivityActorType.User,
          actorId: USER_ID,
          action: ArtifactActivityAction.StatusChange,
          before: "DRAFT",
          after: "APPROVED",
        },
      ],
    });

    expect(createMany).not.toHaveBeenCalled();
    expect(inserted).toBe(0);
  });

  it("rejects an out-of-vocabulary action before touching the DB", async () => {
    await expect(
      artifactActivityService.recordActivityEvents({
        organizationId: ORG_ID,
        events: [
          {
            artifactId: "a1",
            actorType: ArtifactActivityActorType.User,
            actorId: USER_ID,
            // @ts-expect-error — invalid action value must be rejected by Zod.
            action: "deleted",
          },
        ],
      })
    ).rejects.toThrow();
    expect(mockWithDbTx).not.toHaveBeenCalled();
  });
});

describe("artifactActivityService.listActivityEvents", () => {
  it("scopes by org + artifact and orders newest-first", async () => {
    const findMany = mockFindMany([makeRow({ id: "e1" })]);

    const result = await artifactActivityService.listActivityEvents({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
    });

    const args = findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
    });
    expect(args.orderBy).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].id).toBe("e1");
    expect(result.nextCursor).toBeNull();
  });

  it("clamps limit to the max and requests a lookahead row", async () => {
    const findMany = mockFindMany([]);

    await artifactActivityService.listActivityEvents({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
      limit: 500,
    });

    expect(findMany.mock.calls[0][0].take).toBe(101);
  });

  it("returns nextCursor and trims the lookahead row when more pages exist", async () => {
    const rows = [
      makeRow({ id: "e1" }),
      makeRow({ id: "e2" }),
      makeRow({ id: "e3" }),
    ];
    const findMany = mockFindMany(rows);

    const result = await artifactActivityService.listActivityEvents({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
      limit: 2,
    });

    expect(findMany.mock.calls[0][0].take).toBe(3);
    expect(result.items.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(result.nextCursor).toBe("e2");
  });

  it("passes the cursor through as a keyset skip when provided", async () => {
    const findMany = mockFindMany([makeRow({ id: "e5" })]);

    await artifactActivityService.listActivityEvents({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
      cursor: "e4",
      limit: 10,
    });

    const args = findMany.mock.calls[0][0];
    expect(args.cursor).toEqual({ id: "e4" });
    expect(args.skip).toBe(1);
  });

  it("omits cursor/skip on the first page", async () => {
    const findMany = mockFindMany([makeRow({ id: "e1" })]);

    await artifactActivityService.listActivityEvents({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
    });

    const args = findMany.mock.calls[0][0];
    expect(args.cursor).toBeUndefined();
    expect(args.skip).toBeUndefined();
  });

  it("rejects a missing organizationId before touching the DB", async () => {
    await expect(
      artifactActivityService.listActivityEvents({
        organizationId: "",
        artifactId: ARTIFACT_ID,
      })
    ).rejects.toThrow();
    expect(mockWithDb).not.toHaveBeenCalled();
  });

  it("unwraps the Prisma.JsonNull sentinel on read to a plain null", async () => {
    mockFindMany([
      makeRow({ id: "e1", before: Prisma.JsonNull, after: Prisma.JsonNull }),
    ]);

    const result = await artifactActivityService.listActivityEvents({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
    });

    expect(result.items[0].before).toBeNull();
    expect(result.items[0].after).toBeNull();
  });
});

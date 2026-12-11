import { describe, expect, it, type Mock, vi } from "vitest";
import type { PrismaClient } from "../generated/client";
import {
  type BackfillClient,
  runBackfill,
} from "../scripts/backfill-definition-versions";
import { baselineContext } from "../scripts/seed/__tests__/fixtures/baseline-org";
import { createMockPrisma } from "../scripts/seed/__tests__/fixtures/mock-prisma";
import { type CoreSeedResult, seedCoreEntities } from "../scripts/seed/core";
import { seedCustomizationEntities } from "../scripts/seed/customization";
import { seedExtendedEntities } from "../scripts/seed/extended";
import { seedIntegrationEntities } from "../scripts/seed/integrations";
import { EXPECTED_SEED_WRITE_FINGERPRINTS } from "./test-helpers/seed-write-fingerprints";

const WIDE_WRITE_METHODS = ["create", "update", "upsert"] as const;
type WideWriteMethod = (typeof WIDE_WRITE_METHODS)[number];

const DELEGATE_MOCK_METHODS = [
  "findUnique",
  "findFirst",
  "findMany",
  "count",
  "updateMany",
  "deleteMany",
  ...WIDE_WRITE_METHODS,
] as const;
type DelegateMock = Record<(typeof DELEGATE_MOCK_METHODS)[number], Mock>;

type RecordedWrite = {
  model: string;
  method: WideWriteMethod;
  args: Record<string, unknown>;
};

const RECORD_NOT_FOUND_CODE = "P2025";

const FINGERPRINT_PRINT_ENV = "PRINT_SEED_WRITE_FINGERPRINTS";

function recordNotFoundError(): Error & { code: string } {
  const error = new Error(
    "An operation failed because it depends on one or more records that were required but not found."
  ) as Error & { code: string };
  error.code = RECORD_NOT_FOUND_CODE;
  return error;
}

function delegateEntries(prisma: PrismaClient): [string, DelegateMock][] {
  const entries: [string, unknown][] = Object.entries(prisma);
  return entries.filter((entry): entry is [string, DelegateMock] =>
    isDelegateMock(entry[1])
  );
}

function buildResolvingMock() {
  const prisma = createMockPrisma();
  for (const [, delegate] of delegateEntries(prisma)) {
    delegate.findUnique.mockResolvedValue(null);
    delegate.findFirst.mockResolvedValue(null);
    delegate.findMany.mockResolvedValue([]);
    delegate.count.mockResolvedValue(0);
    for (const method of WIDE_WRITE_METHODS) {
      delegate[method].mockImplementation((args: unknown) =>
        Promise.resolve({
          id:
            nestedId(args, "create") ??
            nestedId(args, "data") ??
            nestedId(args, "where") ??
            "fallback-id",
        })
      );
    }
    delegate.updateMany.mockResolvedValue({ count: 0 });
    delegate.deleteMany.mockResolvedValue({ count: 0 });
  }
  return prisma;
}

function recordedWrites(prisma: PrismaClient): RecordedWrite[] {
  const writes: RecordedWrite[] = [];
  for (const [model, delegate] of delegateEntries(prisma)) {
    for (const method of WIDE_WRITE_METHODS) {
      const calls: unknown[][] = delegate[method].mock.calls;
      for (const call of calls) {
        writes.push({
          model,
          method,
          args: (call[0] ?? {}) as Record<string, unknown>,
        });
      }
    }
  }
  return writes;
}

function writeFingerprint(write: RecordedWrite): string {
  const keys = Object.keys(write.args)
    .filter((key) => key !== "select")
    .sort()
    .join("+");
  const where = write.args.where as { id?: string } | undefined;
  const create = write.args.create as { id?: string } | undefined;
  const data = write.args.data as { id?: string } | undefined;
  const identity =
    where?.id ??
    create?.id ??
    data?.id ??
    compoundKeyIdentity(write.args.where) ??
    "<none>";
  return `${write.model}.${write.method}(${keys}) id=${identity}`;
}

function compoundKeyIdentity(where: unknown): string | undefined {
  if (typeof where !== "object" || where === null) {
    return;
  }
  const [compound] = Object.values(where);
  if (typeof compound !== "object" || compound === null) {
    return;
  }
  return Object.values(compound).map(String).join(":");
}

async function driveSeedModules(): Promise<{
  prisma: ReturnType<typeof buildResolvingMock>;
  coreResult: CoreSeedResult;
}> {
  const prisma = buildResolvingMock();
  const coreResult = await seedCoreEntities(prisma, baselineContext);
  await seedIntegrationEntities(prisma, baselineContext, coreResult);
  await seedCustomizationEntities(prisma, baselineContext, coreResult);
  await seedExtendedEntities(prisma, baselineContext, coreResult);
  return { prisma, coreResult };
}

type BackfillRecorder = { writes: RecordedWrite[] };

type OccurrenceLookup = { exists: boolean };

function makeBackfillClient(
  recorder: BackfillRecorder,
  lookup: OccurrenceLookup = { exists: false }
): BackfillClient {
  const record =
    (model: string, method: WideWriteMethod) =>
    (args: Record<string, unknown>) => {
      recorder.writes.push({ model, method, args });
      return Promise.resolve({ id: "occurrence-1" });
    };
  return {
    agentComponentVersion: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce([
          {
            id: "acv-1",
            organizationId: "org-1",
            componentKind: "agent",
            componentKey: "reviewer",
            source: "local",
            contentHash: "hash-1",
            content: "body",
            format: null,
            definitionVersionId: null,
          },
        ])
        .mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    definitionVersion: {
      upsert: vi.fn().mockResolvedValue({ id: "dv-1" }),
    },
    sourceOccurrence: {
      findFirst: vi
        .fn()
        .mockResolvedValue(lookup.exists ? { id: "occurrence-1" } : null),
      create: vi.fn().mockImplementation(record("sourceOccurrence", "create")),
      update: vi.fn().mockImplementation(record("sourceOccurrence", "update")),
    },
    agentComponentSessionUsage: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  } as unknown as BackfillClient;
}

describe("characterization: the writes packages/database issues", () => {
  it("seeds the same models, the same number of times, targeting the same ids", async () => {
    const { prisma } = await driveSeedModules();

    const actual = recordedWrites(prisma).map(writeFingerprint).sort();

    if (process.env[FINGERPRINT_PRINT_ENV] === "1") {
      console.log(`\n${actual.join("\n")}\n`);
    }

    expect(actual).toEqual(EXPECTED_SEED_WRITE_FINGERPRINTS);
  });

  it("keeps every seeded upsert a single-row upsert with where/create/update", async () => {
    const { prisma } = await driveSeedModules();
    const upserts = recordedWrites(prisma).filter(
      (write) => write.method === "upsert"
    );

    expect(upserts.length).toBeGreaterThanOrEqual(40);
    for (const write of upserts) {
      expect(Object.keys(write.args)).toEqual(
        expect.arrayContaining(["where", "create", "update"])
      );
    }
  });

  it("scopes every seeded write it can to the baseline organization", async () => {
    const { prisma } = await driveSeedModules();
    const scoped = recordedWrites(prisma).filter((write) => {
      const create = write.args.create as
        | { organizationId?: string | null }
        | undefined;
      return create !== undefined && "organizationId" in create;
    });

    expect(scoped.length).toBeGreaterThan(0);
    for (const write of scoped) {
      const create = write.args.create as { organizationId?: string | null };
      expect(create.organizationId).toBe(baselineContext.organizationId);
    }
  });

  it("propagates P2025 out of the definition-version backfill when the occurrence row vanishes", async () => {
    const recorder: BackfillRecorder = { writes: [] };
    const client = makeBackfillClient(recorder, { exists: true });
    vi.mocked(client.sourceOccurrence.update).mockRejectedValue(
      recordNotFoundError()
    );

    await expect(
      runBackfill(client, { log: () => undefined })
    ).rejects.toMatchObject({ code: RECORD_NOT_FOUND_CODE });
  });

  it("propagates a failing seed upsert out of the seed module", async () => {
    const prisma = buildResolvingMock();
    const p = vi.mocked(prisma, true);
    p.team.upsert.mockRejectedValue(recordNotFoundError());

    await expect(
      seedCoreEntities(prisma, baselineContext)
    ).rejects.toMatchObject({ code: RECORD_NOT_FOUND_CODE });
  });
});

describe("narrowing: no discarded write returns every column", () => {
  const CONSUMED_SEED_WRITE = "team.upsert";

  it("narrows every discarded seed-module write to the model primary key", async () => {
    const { prisma } = await driveSeedModules();
    const wide = recordedWrites(prisma).filter(
      (write) => write.args.select === undefined
    );

    expect(wide.map((write) => `${write.model}.${write.method}`)).toEqual([
      CONSUMED_SEED_WRITE,
    ]);
  });

  it("still consumes the one write it leaves un-narrowed", async () => {
    const prisma = buildResolvingMock();
    const p = vi.mocked(prisma, true);
    const resolvedTeamId = "resolved-only-from-the-upsert-response";
    vi.mocked(prisma.team.upsert, { partial: true }).mockResolvedValue({
      id: resolvedTeamId,
    });

    const coreResult = await seedCoreEntities(prisma, baselineContext);

    const requestedTeamId = p.team.upsert.mock.calls[0][0].create.id as string;
    expect(requestedTeamId).not.toBe(resolvedTeamId);
    expect(coreResult.teamId).toBe(resolvedTeamId);
  });

  it("selects exactly the primary key, never a wider projection", async () => {
    const { prisma } = await driveSeedModules();
    const narrowed = recordedWrites(prisma).filter(
      (write) => write.args.select !== undefined
    );

    expect(narrowed.length).toBeGreaterThanOrEqual(40);
    for (const write of narrowed) {
      expect(write.args.select).toEqual(
        COMPOSITE_PRIMARY_KEYS[write.model] ?? { id: true }
      );
    }
  });

  it("narrows the definition-version backfill's occurrence create and update", async () => {
    const recorder: BackfillRecorder = { writes: [] };
    await runBackfill(makeBackfillClient(recorder, { exists: false }), {
      log: () => undefined,
    });
    await runBackfill(makeBackfillClient(recorder, { exists: true }), {
      log: () => undefined,
    });

    expect(recorder.writes.map((write) => write.method).sort()).toEqual([
      "create",
      "update",
    ]);
    for (const write of recorder.writes) {
      expect(write.args.select).toEqual({ id: true });
    }
  });
});

function isDelegateMock(value: unknown): value is DelegateMock {
  if (value === null || typeof value !== "object") {
    return false;
  }
  return DELEGATE_MOCK_METHODS.every(
    (method) => method in value && vi.isMockFunction(Reflect.get(value, method))
  );
}

function nestedId(args: unknown, key: "create" | "data" | "where"): unknown {
  if (args === null || typeof args !== "object") {
    return undefined;
  }
  const container: unknown = Reflect.get(args, key);
  if (container === null || typeof container !== "object") {
    return undefined;
  }
  return "id" in container ? container.id : undefined;
}

const COMPOSITE_PRIMARY_KEYS: Readonly<
  Partial<Record<string, Record<string, true>>>
> = {
  pullRequestCommentAcquisition: { pullRequestDetailId: true, lane: true },
};

import { Prisma, type TransactionClient } from "@repo/database";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import { mockDeep } from "vitest-mock-extended";
import {
  asTx,
  getMockWithDb,
  mockWithDbCall,
  mockWithDbTx,
} from "@/__tests__/utils/db-helpers";
import {
  findPhantoms,
  main,
  type PhantomCandidate,
  purgePhantoms,
} from "../../scripts/purge-phantom-sessions.js";
import type { ScriptOutput } from "../../scripts/script-progress-output.js";

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  return {
    ...actual,
    withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  };
});

const mockCandidate = (
  overrides: Partial<PhantomCandidate> = {}
): PhantomCandidate => ({
  artifactId: "art-1",
  externalSessionId: "ses-1",
  organizationId: "org-1",
  eventCount: BigInt(25),
  eventSpanMs: 200,
  ...overrides,
});

describe("findPhantoms", () => {
  it("omits the org predicate entirely when orgId is null", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);

    await findPhantoms(asTx({ $queryRaw: queryRaw }), null);

    const { fragment } = capturedOrgFilter(queryRaw);
    expect(fragment.sql).toBe("");
    expect(fragment.values).toEqual([]);
  });

  it("splices a parameterized org predicate into the WHERE clause when orgId is provided", async () => {
    const queryRaw = vi.fn().mockResolvedValue([mockCandidate()]);

    const result = await findPhantoms(
      asTx({ $queryRaw: queryRaw }),
      TEST_ORG_ID
    );

    const { before, fragment, after } = capturedOrgFilter(queryRaw);
    expect(fragment.sql).toMatch(ORG_PREDICATE_SQL);
    expect(fragment.values).toEqual([TEST_ORG_ID]);
    expect(before).toMatch(WHERE_CLAUSE_TAIL);
    expect(after).toMatch(GROUP_BY_HEAD);
    expect(result).toEqual([mockCandidate()]);
  });
});

describe("purgePhantoms", () => {
  it("returns 0 for empty candidates without DB call", async () => {
    const mockTx = mockDeep<TransactionClient>({
      fallbackMockImplementation: failUnconfiguredTxMember,
    });
    const count = await purgePhantoms(mockTx, []);
    expect(count).toBe(0);
    expect(mockTx.artifact.deleteMany).not.toHaveBeenCalled();
  });

  it("returns actual deleted count from deleteMany", async () => {
    const mockTx = mockDeep<TransactionClient>({
      fallbackMockImplementation: failUnconfiguredTxMember,
    });
    mockTx.artifact.deleteMany.mockResolvedValue({ count: 3 });
    const candidates = [
      mockCandidate({ artifactId: "a1" }),
      mockCandidate({ artifactId: "a2" }),
      mockCandidate({ artifactId: "a3" }),
      mockCandidate({ artifactId: "a4" }),
    ];
    const count = await purgePhantoms(mockTx, candidates);
    expect(count).toBe(3);
    expect(mockTx.artifact.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["a1", "a2", "a3", "a4"] } },
    });
  });
});

describe("main — dry-run default", () => {
  let pooledDb: ReturnType<typeof createMockDb>;
  let txDb: ReturnType<typeof createMockDb>;
  let output: ReturnType<typeof createMockOutput>;
  let restoreEnv: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    restoreEnv = captureEnv("DRY_RUN", "ORG_ID");
    pooledDb = createMockDb(POOLED_CANDIDATE_ID);
    txDb = createMockDb(TX_CANDIDATE_ID);
    output = createMockOutput();
    mockWithDbCall(pooledDb);
    mockWithDbTx(txDb);
    vi.spyOn(process, "exit").mockImplementation(((
      code?: string | number | null | undefined
    ) => {
      throw new Error(`process.exit:${code}`);
    }) as typeof process.exit);
  });

  afterEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("defaults to dry-run when DRY_RUN env var is absent", async () => {
    setEnv("DRY_RUN", undefined);
    setEnv("ORG_ID", TEST_ORG_ID);

    await main(output);

    expect(pooledDb.artifact.deleteMany).not.toHaveBeenCalled();
    expect(txDb.artifact.deleteMany).not.toHaveBeenCalled();
    expect(getMockWithDb().tx).not.toHaveBeenCalled();
    expect(output.log).toHaveBeenCalledWith(
      expect.stringContaining("Phantom purge")
    );
    const { fragment } = capturedOrgFilter(pooledDb.$queryRaw);
    expect(fragment.sql).toMatch(ORG_PREDICATE_SQL);
    expect(fragment.values).toEqual([TEST_ORG_ID]);
  });

  it("dry-run is true when DRY_RUN=1", async () => {
    setEnv("DRY_RUN", "1");
    setEnv("ORG_ID", TEST_ORG_ID);

    await main(output);

    expect(pooledDb.artifact.deleteMany).not.toHaveBeenCalled();
    expect(txDb.artifact.deleteMany).not.toHaveBeenCalled();
    expect(getMockWithDb().tx).not.toHaveBeenCalled();
  });

  it("previews without deleting when DRY_RUN and ORG_ID are both unset", async () => {
    setEnv("DRY_RUN", undefined);
    setEnv("ORG_ID", undefined);

    await main(output);

    const { fragment } = capturedOrgFilter(pooledDb.$queryRaw);
    expect(fragment.sql).toBe("");
    expect(pooledDb.artifact.deleteMany).not.toHaveBeenCalled();
    expect(txDb.artifact.deleteMany).not.toHaveBeenCalled();
    expect(getMockWithDb().tx).not.toHaveBeenCalled();
  });

  it("dry-run is false only when DRY_RUN=0", async () => {
    setEnv("DRY_RUN", "0");
    setEnv("ORG_ID", TEST_ORG_ID);

    await main(output);

    expect(getMockWithDb().tx).toHaveBeenCalledOnce();
    expect(txDb.artifact.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: [TX_CANDIDATE_ID] } },
    });
    expect(pooledDb.artifact.deleteMany).not.toHaveBeenCalled();
    expect(txDb.$queryRaw).toHaveBeenCalledOnce();
    const { fragment } = capturedOrgFilter(txDb.$queryRaw);
    expect(fragment.sql).toMatch(ORG_PREDICATE_SQL);
    expect(fragment.values).toEqual([TEST_ORG_ID]);
  });
});

describe("main — cross-org safety", () => {
  it("exits with error when DRY_RUN=0 and ORG_ID is unset", async () => {
    const savedDryRun = process.env.DRY_RUN;
    const savedOrgId = process.env.ORG_ID;
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(((
      code?: string | number | null | undefined
    ) => {
      throw new Error(`process.exit:${code}`);
    }) as typeof process.exit);
    const deferred = createDeferredErrorOutput();

    try {
      process.env.DRY_RUN = "0";
      delete process.env.ORG_ID;

      const run = main(deferred.output);
      await Promise.resolve();

      expect(deferred.output.error).toHaveBeenCalledWith(
        expect.stringContaining("ORG_ID is required")
      );
      expect(exitSpy).not.toHaveBeenCalled();

      deferred.resolveError();

      await expect(run).rejects.toThrow("process.exit:1");

      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      exitSpy.mockRestore();
      if (savedDryRun === undefined) {
        delete process.env.DRY_RUN;
      } else {
        process.env.DRY_RUN = savedDryRun;
      }
      if (savedOrgId === undefined) {
        delete process.env.ORG_ID;
      } else {
        process.env.ORG_ID = savedOrgId;
      }
    }
  });
});

const TEST_ORG_ID = "11111111-1111-4111-8111-111111111111";

const POOLED_CANDIDATE_ID = "art-pooled";
const TX_CANDIDATE_ID = "art-tx";

const ORG_PREDICATE_SQL = /^AND\s+a\."organization_id"\s*=\s*\?::uuid$/;
const WHERE_CLAUSE_TAIL = /WHERE\s+tu\."id"\s+IS\s+NULL\s*$/;
const GROUP_BY_HEAD = /^\s*GROUP BY/;

function capturedOrgFilter(queryRaw: Mock) {
  const call = queryRaw.mock.calls[0];
  if (call === undefined) {
    throw new Error("expected a $queryRaw call, got none");
  }
  const [strings, ...interpolations] = call as [
    readonly string[],
    ...unknown[],
  ];
  if (interpolations.length !== 1) {
    throw new Error(
      `expected exactly one interpolation, got ${interpolations.length}`
    );
  }
  const fragment = interpolations[0];
  if (!(fragment instanceof Prisma.Sql)) {
    throw new Error("expected the org filter to be a Prisma.Sql fragment");
  }
  return { before: strings[0], fragment, after: strings[1] };
}

function createMockDb(artifactId: string) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([mockCandidate({ artifactId })]),
    artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
}

function setEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    Reflect.deleteProperty(process.env, key);
    return;
  }
  process.env[key] = value;
}

function captureEnv(...keys: string[]) {
  const saved = keys.map((key) => [key, process.env[key]] as const);
  return () => {
    for (const [key, value] of saved) {
      setEnv(key, value);
    }
  };
}

function createMockOutput() {
  return {
    log: vi.fn(async (..._parts: unknown[]) => {}),
    warn: vi.fn(async (..._parts: unknown[]) => {}),
    error: vi.fn(async (..._parts: unknown[]) => {}),
  } satisfies ScriptOutput;
}

function createDeferredErrorOutput() {
  let resolveError: () => void;
  const errorPromise = new Promise<void>((resolve) => {
    resolveError = resolve;
  });
  const output = {
    log: vi.fn(async (..._parts: unknown[]) => {}),
    warn: vi.fn(async (..._parts: unknown[]) => {}),
    error: vi.fn(() => errorPromise),
  } satisfies ScriptOutput;
  return {
    output,
    resolveError: () => resolveError(),
  };
}

function failUnconfiguredTxMember(): never {
  throw new Error(
    "purgePhantoms reached a tx member this test did not configure"
  );
}

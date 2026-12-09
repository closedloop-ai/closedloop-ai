import { type Mock, vi } from "vitest";

export type MeshDb = {
  sessionMeshPresence: Record<
    | "findFirst"
    | "findFirstOrThrow"
    | "findMany"
    | "updateMany"
    | "createMany"
    | "deleteMany",
    Mock
  >;
  sessionMeshMessage: Record<
    | "createMany"
    | "findFirst"
    | "findUnique"
    | "findMany"
    | "updateMany"
    | "deleteMany",
    Mock
  >;
  sessionMeshDelivery: Record<
    | "findFirst"
    | "findMany"
    | "createMany"
    | "updateMany"
    | "updateManyAndReturn",
    Mock
  >;
  sessionMeshSubscription: Record<"findFirst" | "findMany" | "upsert", Mock>;
  sessionMeshCoordinationEvent: Record<"createMany", Mock>;
  sessionMeshMetricEvent: Record<
    | "create"
    | "createMany"
    | "findFirst"
    | "findUnique"
    | "findUniqueOrThrow"
    | "findMany"
    | "deleteMany",
    Mock
  >;
  pullRequestDetail: Record<"findFirst", Mock>;
  $queryRaw: Mock;
};

export function createMeshDb(): MeshDb {
  return {
    sessionMeshPresence: {
      findFirst: vi.fn(),
      findFirstOrThrow: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      createMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    sessionMeshMessage: {
      createMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    sessionMeshDelivery: {
      findFirst: vi.fn(),
      findMany: vi.fn(async () => []),
      createMany: vi.fn(),
      updateMany: vi.fn(),
      updateManyAndReturn: vi.fn(async () => []),
    },
    sessionMeshCoordinationEvent: {
      createMany: vi.fn(async () => ({ count: 0 })),
    },
    sessionMeshSubscription: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      upsert: vi.fn(),
    },
    sessionMeshMetricEvent: {
      create: vi.fn(),
      createMany: vi.fn(async () => ({ count: 0 })),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    pullRequestDetail: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
  };
}

export type MeshDbCall = { kind: "plain" | "tx"; options: unknown };

export const meshDbState: { db: MeshDb; calls: MeshDbCall[] } = {
  db: createMeshDb(),
  calls: [],
};

export function resetMeshDb(): MeshDb {
  meshDbState.db = createMeshDb();
  meshDbState.calls = [];
  return meshDbState.db;
}

export function meshWithDb() {
  const plain = <T>(fn: (client: MeshDb) => T): T => {
    meshDbState.calls.push({ kind: "plain", options: undefined });
    return fn(meshDbState.db);
  };
  const tx = <T>(fn: (client: MeshDb) => T, options?: unknown): T => {
    meshDbState.calls.push({ kind: "tx", options });
    return fn(meshDbState.db);
  };
  return Object.assign(plain, { tx });
}

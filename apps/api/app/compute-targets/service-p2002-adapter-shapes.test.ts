import { beforeEach, describe, expect, it, vi } from "vitest";
import { withNoCloudSentinels } from "@/__tests__/support/compute-targets/service.test-fixtures";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  deleteTranscriptObjects: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  ApiKeySource: {
    DESKTOP_MANAGED: "DESKTOP_MANAGED",
    USER_CREATED: "USER_CREATED",
  },
  withDb: mocks.withDb,
}));

vi.mock("@repo/aws/transcript-storage", () => ({
  deleteTranscriptObjects: mocks.deleteTranscriptObjects,
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, warn: vi.fn(), info: vi.fn() },
}));

const { computeTargetsService, isComputeTargetGatewayConflictResult } =
  await import("./service");

function installDb(db: unknown): void {
  const client = withNoCloudSentinels(db);
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(client)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(client)
  );
}

function adapterPgUniqueViolation(indexName: string): Error {
  return Object.assign(new Error("Unique constraint failed"), {
    code: "P2002",
    meta: {
      driverAdapterError: {
        name: "DriverAdapterError",
        cause: {
          originalCode: "23505",
          kind: "UniqueConstraintViolation",
          constraint: { index: indexName },
        },
      },
    },
  });
}

/**
 * The `register` path to the failing write: three `findFirst` probes must all
 * miss (no cross-tenant holder, no target already on this gateway, no target
 * already on this machine name) before it reaches the `create` that races.
 */
function installRejectingCreate(error: Error): void {
  installDb({
    computeTarget: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockRejectedValue(error),
    },
  });
}

function registerWithContestedGateway(): ReturnType<
  typeof computeTargetsService.register
> {
  return computeTargetsService.register("org-1", "user-1", {
    machineName: "machine-1",
    platform: "darwin",
    supportedOperations: [],
    gatewayId: "gateway-contested",
  });
}

describe("gateway conflict on the adapter-pg P2002 envelope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps the gateway unique violation to a conflict on REGISTER too", async () => {
    installRejectingCreate(
      adapterPgUniqueViolation("compute_targets_gateway_id_unique_idx")
    );

    const result = await registerWithContestedGateway();

    expect(isComputeTargetGatewayConflictResult(result)).toBe(true);
  });

  it("still rethrows the co-located machine-name unique from REGISTER", async () => {
    // The `create` writes the machine name, so this constraint is the one

    const unrelated = adapterPgUniqueViolation(
      "compute_targets_user_id_machine_name_key"
    );
    installRejectingCreate(unrelated);

    await expect(registerWithContestedGateway()).rejects.toBe(unrelated);
  });
});

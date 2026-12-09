import type { JsonObject } from "@repo/api/src/types/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildTarget,
  installDb,
} from "@/__tests__/support/compute-targets/service.test-fixtures";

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

import { computeTargetsService } from "./service";
import { registerComputeTargetValidator } from "./validators";

describe("computeTargetsService register capabilities passthrough", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("copies allowedDirectories and pluginVersion into the stored capabilities blob on first-time registration", async () => {
    const target = buildTarget({ gatewayId: null });
    const create = vi.fn().mockResolvedValue(target);
    const update = vi.fn().mockResolvedValue(target);
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(target);
    installDb(mocks.withDb, { computeTarget: { findFirst, create, update } });

    const payload = {
      machineName: "machine-1",
      platform: "darwin" as const,
      supportedOperations: ["git_action"],
      allowedDirectories: ["/repo"],
      pluginVersion: "2.0.0",
    };
    await computeTargetsService.register("org-1", "user-1", payload);
    await computeTargetsService.register("org-1", "user-1", payload);

    const expectedCapabilities: JsonObject = {
      allowedDirectories: ["/repo"],
      pluginVersion: "2.0.0",
    };
    const data = expect.objectContaining({
      capabilities: expectedCapabilities,
    });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data }));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data }));
  });

  it("accepts an old Desktop register body carrying desktopSecurityUpgradeProtocolVersion without persisting it", async () => {
    const oldDesktopRegisterBody = {
      machineName: "machine-1",
      platform: "darwin",
      supportedOperations: ["git_action"],
      capabilities: {},
      desktopSecurityUpgradeProtocolVersion: 1,
    };
    const parsed = registerComputeTargetValidator.safeParse(
      oldDesktopRegisterBody
    );
    expect(parsed.success).toBe(true);
    expect(parsed.data).not.toHaveProperty(
      "desktopSecurityUpgradeProtocolVersion"
    );

    const target = buildTarget({ gatewayId: null });
    const create = vi.fn().mockResolvedValue(target);
    const update = vi.fn().mockResolvedValue(target);
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(target);
    installDb(mocks.withDb, { computeTarget: { findFirst, create, update } });

    await computeTargetsService.register(
      "org-1",
      "user-1",
      oldDesktopRegisterBody
    );
    await computeTargetsService.register(
      "org-1",
      "user-1",
      oldDesktopRegisterBody
    );

    expect(create.mock.calls[0]?.[0]?.data.capabilities).toStrictEqual({});
    expect(update.mock.calls[0]?.[0]?.data.capabilities).toStrictEqual({});
  });

  it("omits allowedDirectories from capabilities when the key is present but falsy", async () => {
    const create = vi.fn().mockResolvedValue(buildTarget({ gatewayId: null }));
    installDb(mocks.withDb, {
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue(null),
        create,
      },
    });

    await computeTargetsService.register("org-1", "user-1", {
      machineName: "machine-1",
      platform: "darwin",
      supportedOperations: ["git_action"],
      allowedDirectories: undefined,
    });

    const data = create.mock.calls[0]?.[0]?.data;
    expect(Object.hasOwn(data.capabilities, "allowedDirectories")).toBe(false);
  });

  it("omits pluginVersion from capabilities when the key is present but falsy", async () => {
    const create = vi.fn().mockResolvedValue(buildTarget({ gatewayId: null }));
    installDb(mocks.withDb, {
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue(null),
        create,
      },
    });

    await computeTargetsService.register("org-1", "user-1", {
      machineName: "machine-1",
      platform: "darwin",
      supportedOperations: ["git_action"],
      pluginVersion: "",
    });

    const data = create.mock.calls[0]?.[0]?.data;
    expect(data.capabilities).toStrictEqual({});
  });
});

describe("computeTargetsService register with a gatewayId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("re-throws a P2002 error whose target is neither a string nor an array without remapping it to a gateway conflict", async () => {
    const opaqueTargetP2002 = Object.assign(
      new Error("Unique constraint failed"),
      { code: "P2002", meta: { target: 42 } }
    );
    installDb(mocks.withDb, {
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockRejectedValue(opaqueTargetP2002),
      },
    });

    await expect(
      computeTargetsService.register("org-1", "user-1", {
        machineName: "machine-1",
        platform: "darwin",
        gatewayId: "gateway-1",
        capabilities: {},
        supportedOperations: [],
      })
    ).rejects.toThrow("Unique constraint failed");
  });
});

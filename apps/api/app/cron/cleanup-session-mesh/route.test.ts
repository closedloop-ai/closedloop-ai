import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  validateCronSecret: vi.fn(),
  meshSweep: vi.fn(),
  claireSweep: vi.fn(),
}));

vi.mock("@/lib/auth/cron-secret", () => ({
  validateCronSecret: mocks.validateCronSecret,
}));
vi.mock("@/app/session-mesh/retention-service", () => ({
  sessionMeshRetentionService: { sweep: mocks.meshSweep },
}));
vi.mock("@/app/session-mesh/claire/retention-service", () => ({
  claireRetentionService: { sweep: mocks.claireSweep },
}));

import { GET } from "./route";

const MESH_RESULT = { messages: 3, hasMore: false };
const CLAIRE_RESULT = { artifacts: 2, events: 5, hasMore: false };

function request() {
  return GET(new Request("https://api.example.test/cron/cleanup-session-mesh"));
}

describe("ISS-11142 cleanup-session-mesh cron", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.validateCronSecret.mockReturnValue(null);
    mocks.meshSweep.mockResolvedValue(MESH_RESULT);
    mocks.claireSweep.mockResolvedValue(CLAIRE_RESULT);
  });

  it("runs the Claire retention sweep alongside the mesh sweep", async () => {
    const response = await request();

    expect(response.status).toBe(200);
    expect(mocks.claireSweep).toHaveBeenCalledTimes(1);
    expect(await response.json()).toMatchObject({
      success: true,
      data: { ...MESH_RESULT, claire: CLAIRE_RESULT },
    });
  });

  it("still sweeps Claire when the mesh sweep fails", async () => {
    mocks.meshSweep.mockRejectedValue(new Error("mesh sweep failed"));

    const response = await request();

    expect(response.status).toBe(500);
    expect(mocks.claireSweep).toHaveBeenCalledTimes(1);
  });

  it("fails the run when the Claire sweep fails", async () => {
    mocks.claireSweep.mockRejectedValue(new Error("claire sweep failed"));

    expect((await request()).status).toBe(500);
  });

  it("does not sweep without the cron secret", async () => {
    mocks.validateCronSecret.mockReturnValue(
      new Response(null, { status: 401 })
    );

    expect((await request()).status).toBe(401);
    expect(mocks.meshSweep).not.toHaveBeenCalled();
    expect(mocks.claireSweep).not.toHaveBeenCalled();
  });
});

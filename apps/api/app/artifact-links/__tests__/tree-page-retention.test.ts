import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sweep: vi.fn(),
  fold: vi.fn(),
  auth: vi.fn(),
}));
vi.mock("@/app/artifact-links/service", () => ({
  artifactLinksService: { sweepExpiredTreePages: mocks.sweep },
}));
vi.mock("@/app/artifacts/project-tree-service", () => ({
  projectTreeService: { foldSortMarks: mocks.fold },
}));
vi.mock("@/lib/auth/cron-secret", () => ({ validateCronSecret: mocks.auth }));

import {
  GET,
  maxDuration,
} from "@/app/cron/cleanup-artifact-link-tree-pages/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockReturnValue(null);
  mocks.sweep.mockResolvedValue(12);
  mocks.fold.mockResolvedValue({ folded: 30, pruned: 2 });
});

describe("tree snapshot retention route", () => {
  it("sweeps only an authenticated invocation", async () => {
    expect(maxDuration).toBe(300);
    const request = new Request(
      "http://api.test/cron/cleanup-artifact-link-tree-pages"
    );
    mocks.auth.mockReturnValueOnce(new Response(null, { status: 401 }));
    expect((await GET(request)).status).toBe(401);
    expect(mocks.sweep).not.toHaveBeenCalled();
    const response = await GET(request);
    expect(response.status).toBe(200);
    expect(mocks.sweep).toHaveBeenCalledTimes(1);
    expect(await response.json()).toMatchObject({ data: { deleted: 12 } });
  });

  it("ISS-14439 folds sort marks in the same run, each sweep in its own failure domain", async () => {
    const request = new Request(
      "http://api.test/cron/cleanup-artifact-link-tree-pages"
    );
    const response = await GET(request);
    expect(mocks.fold).toHaveBeenCalledTimes(1);
    expect(await response.json()).toMatchObject({
      data: { deleted: 12, folded: 30, pruned: 2 },
    });
    mocks.sweep.mockRejectedValueOnce(new Error("database unavailable"));
    expect((await GET(request)).status).toBe(500);
    expect(mocks.fold).toHaveBeenCalledTimes(2);
    mocks.fold.mockRejectedValueOnce(new Error("database unavailable"));
    expect((await GET(request)).status).toBe(500);
    expect(mocks.sweep).toHaveBeenCalledTimes(3);
  });

  it("reports a failed sweep as an error", async () => {
    mocks.sweep.mockRejectedValue(new Error("database unavailable"));
    expect(
      (
        await GET(
          new Request("http://api.test/cron/cleanup-artifact-link-tree-pages")
        )
      ).status
    ).toBe(500);
  });
});

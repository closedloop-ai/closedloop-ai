import { stableUtcDayWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import { describe, expect, it, vi } from "vitest";
import { buildSummary, sessionMeshImpactService } from "./impact-summary";

const db = vi.hoisted(() => ({
  sessionMeshImpactCache: { findUnique: vi.fn() },
  sessionMeshImpactState: { findUnique: vi.fn() },
  sessionMeshImpactDirtyFact: { findFirst: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock("@repo/database", async (original) => {
  const run = <T>(fn: (client: typeof db) => Promise<T>) => fn(db);
  run.tx = run;
  return { ...(await original<object>()), withDb: run };
});

describe("Mesh warm snapshot freshness", () => {
  it("checks pending source marks before returning an unexpired cached snapshot", async () => {
    const now = new Date();
    const nominal = stableUtcDayWindow(7, now);
    const window = { from: nominal.start, to: nominal.end };
    const snapshot = buildSummary(
      window,
      undefined,
      window.from,
      [],
      now,
      false,
      null,
      window.from
    );
    db.sessionMeshImpactCache.findUnique.mockResolvedValue({
      generation: 1n,
      expiresAt: new Date(now.getTime() + 30_000),
      payload: snapshot,
    });
    db.sessionMeshImpactState.findUnique.mockResolvedValue({
      generation: 1n,
      appliedBackfillAt: now,
      rolledUpAt: now,
    });
    db.sessionMeshImpactDirtyFact.findFirst.mockResolvedValue({
      sourceKey: "incident:late-usage",
    });
    const report = await sessionMeshImpactService.read(
      "00000000-0000-4000-8000-000000000001",
      window
    );
    expect(report.stale).toBe(true);
    expect(report.updatedAt).toBe(snapshot.updatedAt);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});

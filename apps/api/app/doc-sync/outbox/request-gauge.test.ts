import { DocSyncRequestKind } from "@repo/database";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  groupBy: vi.fn(),
  emitTelemetryMetric: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: (fn: (db: unknown) => unknown) =>
    fn({ docSyncRequest: { groupBy: mocks.groupBy } }),
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.emitTelemetryMetric,
}));

import { Origin } from "@repo/observability/telemetry/origin";
import { DocSyncRequestGauge, emitDocSyncRequestGauges } from "./request-gauge";

afterEach(() => {
  vi.clearAllMocks();
});

describe("emitDocSyncRequestGauges (PLN-2245 AC-013)", () => {
  it("emits each kind's pending count, and the oldest age only for a kind with requests pending", async () => {
    const now = new Date("2026-10-30T12:00:00.000Z");
    mocks.groupBy.mockResolvedValue([
      {
        kind: DocSyncRequestKind.COMMENT_MARKS,
        _count: { _all: 3 },
        _min: { createdAt: new Date("2026-10-30T11:59:00.000Z") },
      },
      {
        kind: DocSyncRequestKind.PUBLISH_LATEST,
        _count: { _all: 1 },
        _min: { createdAt: new Date("2026-10-30T11:00:00.000Z") },
      },
    ]);

    await emitDocSyncRequestGauges(now);

    expect(mocks.groupBy).toHaveBeenCalledWith({
      by: ["kind"],
      _count: { _all: true },
      _min: { createdAt: true },
    });
    const samples = mocks.emitTelemetryMetric.mock.calls.map(
      ([sample]) => sample
    );
    expect(samples).toHaveLength(6);
    expect(samples).toEqual(
      expect.arrayContaining([
        sample(
          DocSyncRequestGauge.Pending,
          DocSyncRequestKind.COMMENT_MARKS,
          3
        ),
        sample(
          DocSyncRequestGauge.OldestAgeMs,
          DocSyncRequestKind.COMMENT_MARKS,
          60_000
        ),
        sample(
          DocSyncRequestGauge.Pending,
          DocSyncRequestKind.PUBLISH_LATEST,
          1
        ),
        sample(
          DocSyncRequestGauge.OldestAgeMs,
          DocSyncRequestKind.PUBLISH_LATEST,
          3_600_000
        ),
        sample(
          DocSyncRequestGauge.Pending,
          DocSyncRequestKind.DELETE_DOCUMENT,
          0
        ),
        sample(DocSyncRequestGauge.Pending, DocSyncRequestKind.REVOKE, 0),
      ])
    );
  });
});

function sample(
  metric: DocSyncRequestGauge,
  kind: DocSyncRequestKind,
  value: number
) {
  return { metric, kind, value, origin: Origin.Api };
}

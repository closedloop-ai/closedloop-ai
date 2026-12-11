import { ArtifactStatusCommitResult } from "@repo/api/src/types/artifact-activity";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const captureImmediate = vi.hoisted(() => vi.fn());
const capture = vi.hoisted(() => vi.fn());
const scheduled = vi.hoisted(() => [] as Promise<unknown>[]);

vi.mock("@repo/analytics/server", () => ({
  analytics: { capture, captureImmediate },
}));

vi.mock("@vercel/functions", () => ({
  waitUntil: vi.fn((promise: Promise<unknown>) => {
    scheduled.push(Promise.resolve(promise).catch(() => undefined));
  }),
}));

const logError = vi.hoisted(() => vi.fn());
vi.mock("@repo/observability/log", () => ({
  log: { error: logError, info: vi.fn(), warn: vi.fn() },
}));

import {
  ARTIFACT_STATUS_CHANGED_EVENT,
  captureArtifactStatusChangeAnalytics,
} from "../artifact-status-analytics";

const BASE = {
  organizationId: "org-1",
  userId: "user-1",
  surface: ArtifactStatusEditSurface.Bulk,
  result: ArtifactStatusCommitResult.Committed,
  from: "DRAFT" as string | null | undefined,
  to: "IN_REVIEW",
  artifactCount: 3,
};

async function settle(): Promise<void> {
  await Promise.all(scheduled);
}

beforeEach(() => {
  scheduled.length = 0;
  captureImmediate.mockReset().mockResolvedValue(undefined);
  capture.mockReset();
  logError.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("captureArtifactStatusChangeAnalytics", () => {
  it("captures the canonical event name and property shape", async () => {
    captureArtifactStatusChangeAnalytics(BASE);
    await settle();

    expect(captureImmediate).toHaveBeenCalledTimes(1);
    expect(captureImmediate).toHaveBeenCalledWith({
      distinctId: "user-1",
      event: ARTIFACT_STATUS_CHANGED_EVENT,
      properties: {
        organizationId: "org-1",
        surface: ArtifactStatusEditSurface.Bulk,
        result: ArtifactStatusCommitResult.Committed,
        from: "DRAFT",
        to: "IN_REVIEW",
        artifactCount: 3,
      },
    });
  });

  it("AWAITS the real send instead of the queue-and-forget capture", async () => {
    captureArtifactStatusChangeAnalytics(BASE);
    await settle();

    expect(capture).not.toHaveBeenCalled();
    expect(captureImmediate).toHaveBeenCalledTimes(1);
  });

  it("schedules the send OFF the response path", () => {
    captureArtifactStatusChangeAnalytics(BASE);

    expect(scheduled).toHaveLength(1);
  });

  it("carries a null origin, which says the artifact held NO status", async () => {
    captureArtifactStatusChangeAnalytics({ ...BASE, from: null });
    await settle();

    expect(captureImmediate.mock.calls[0][0].properties.from).toBeNull();
  });

  it("OMITS the origin rather than nulling it when the commit was mixed", async () => {
    captureArtifactStatusChangeAnalytics({ ...BASE, from: undefined });
    await settle();

    const { properties } = captureImmediate.mock.calls[0][0];
    expect("from" in properties).toBe(false);
  });

  it("swallows a delivery failure and logs it, never failing the write", async () => {
    captureImmediate.mockRejectedValue(new Error("posthog down"));

    expect(() => captureArtifactStatusChangeAnalytics(BASE)).not.toThrow();
    await settle();

    expect(logError).toHaveBeenCalledTimes(1);
    expect(logError.mock.calls[0][0]).toContain("artifact status change");
  });
});

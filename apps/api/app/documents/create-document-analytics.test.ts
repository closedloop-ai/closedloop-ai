import { DocumentType } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

const captureImmediate = vi.hoisted(() => vi.fn());
const scheduled = vi.hoisted(() => [] as Promise<unknown>[]);
const logError = vi.hoisted(() => vi.fn());

vi.mock("@repo/analytics/server", () => ({
  analytics: { captureImmediate },
}));

vi.mock("@vercel/functions", () => ({
  waitUntil: vi.fn((promise: Promise<unknown>) => {
    scheduled.push(promise);
  }),
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: logError },
}));

import {
  captureCommittedArtifactCreate,
  DOCUMENTS_API_ARTIFACT_CREATED_EVENT,
} from "./create-document-analytics";

const CREATED = {
  organizationId: "org-1",
  type: DocumentType.Feature,
} as const;

beforeEach(() => {
  captureImmediate.mockReset().mockResolvedValue(undefined);
  logError.mockReset();
  scheduled.length = 0;
});

describe("AC-1 POST /documents create analytics", () => {
  it.each(["session", "api_key"] as const)(
    "emits exactly one content-free route event for %s auth",
    async (authMethod) => {
      captureCommittedArtifactCreate(CREATED, "user-1", authMethod);
      expect(scheduled).toHaveLength(1);
      await Promise.all(scheduled);

      expect(captureImmediate).toHaveBeenCalledExactlyOnceWith({
        distinctId: "user-1",
        event: DOCUMENTS_API_ARTIFACT_CREATED_EVENT,
        properties: {
          artifactType: DocumentType.Feature,
          authMethod,
          organizationId: "org-1",
        },
      });
    }
  );

  it("keeps PostHog delivery failure off the creation result", async () => {
    captureImmediate.mockRejectedValue(new Error("posthog unavailable"));

    expect(() =>
      captureCommittedArtifactCreate(CREATED, "user-1", "api_key")
    ).not.toThrow();
    expect(scheduled).toHaveLength(1);
    await expect(Promise.all(scheduled)).resolves.toEqual([undefined]);
    expect(logError).toHaveBeenCalledTimes(1);
  });
});

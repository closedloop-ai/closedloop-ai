import { ArtifactSectionOrdering } from "@repo/api/src/types/artifact-group-by-mode";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ evaluate: vi.fn() }));

vi.mock("@/lib/feature-flag-identity", () => ({
  evaluateFeatureFlagForAnyIdentity: mocks.evaluate,
}));

import { resolveArtifactSectionOrdering } from "@/lib/artifact-section-ordering";
import { ARTIFACT_STATUS_ROOT_ORDER_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";

const IDENTITY = { clerkUserId: "user_clerk_abc", userId: "u-1" };

function answerWith(answers: {
  rootOrder: boolean | null;
  universal: boolean | null;
}) {
  mocks.evaluate.mockImplementation((flag: unknown) => {
    if (flag === ARTIFACT_STATUS_ROOT_ORDER_SERVER_FLAG) {
      return Promise.resolve(answers.rootOrder);
    }
    throw new Error("unexpected flag");
  });
}

describe("resolveArtifactSectionOrdering", () => {
  beforeEach(() => {
    mocks.evaluate.mockReset();
  });

  it("defaults to today's ordering when neither key is on", async () => {
    answerWith({ rootOrder: false, universal: false });

    await expect(resolveArtifactSectionOrdering(IDENTITY)).resolves.toBe(
      ArtifactSectionOrdering.Retained
    );
  });

  it("picks root-first when the root-order key is on", async () => {
    answerWith({ rootOrder: true, universal: false });

    await expect(resolveArtifactSectionOrdering(IDENTITY)).resolves.toBe(
      ArtifactSectionOrdering.RootFirst
    );
  });

  it("picks retained when only the universal-status key is on", async () => {
    answerWith({ rootOrder: false, universal: true });

    await expect(resolveArtifactSectionOrdering(IDENTITY)).resolves.toBe(
      ArtifactSectionOrdering.Retained
    );
  });

  it("prefers root-first when BOTH keys are on, matching the browser", async () => {
    answerWith({ rootOrder: true, universal: true });

    await expect(resolveArtifactSectionOrdering(IDENTITY)).resolves.toBe(
      ArtifactSectionOrdering.RootFirst
    );
  });

  it("falls back to today's ordering when a key cannot be evaluated", async () => {
    answerWith({ rootOrder: null, universal: null });

    await expect(resolveArtifactSectionOrdering(IDENTITY)).resolves.toBe(
      ArtifactSectionOrdering.Retained
    );
  });

  it("does not ask for the second key once the first decides", async () => {
    answerWith({ rootOrder: true, universal: true });

    await resolveArtifactSectionOrdering(IDENTITY);

    expect(mocks.evaluate).toHaveBeenCalledTimes(1);
  });
});

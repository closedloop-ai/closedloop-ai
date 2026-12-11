import { describe, expect, it } from "vitest";
import { derivePrLifecycle } from "./branch-lifecycle-count";

describe("derivePrLifecycle — assertUnreachablePrState", () => {
  it("throws for an unknown GitHubPRState value that bypasses the union (switch default arm)", () => {
    expect(() =>
      derivePrLifecycle({
        prState: "UNKNOWN_STATE" as Parameters<
          typeof derivePrLifecycle
        >[0]["prState"],
        mergedAt: null,
      })
    ).toThrow("Unhandled GitHubPRState");
  });
});

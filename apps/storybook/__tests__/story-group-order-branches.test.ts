import { describe, expect, it } from "vitest";
import {
  StorybookLifecycle,
  storybookBaselineVersion,
  storybookNextVersion,
  storybookReleaseOfLifecycle,
} from "../story-group-order";

describe("storybookReleaseOfLifecycle", () => {
  it("puts deprecated stories in the baseline and every other lifecycle in the next release", () => {
    expect(storybookReleaseOfLifecycle(StorybookLifecycle.Deprecated)).toBe(
      storybookBaselineVersion
    );
    for (const lifecycle of [
      StorybookLifecycle.Experimental,
      StorybookLifecycle.Preview,
      StorybookLifecycle.Stable,
    ]) {
      expect(storybookReleaseOfLifecycle(lifecycle)).toBe(storybookNextVersion);
    }
  });
});

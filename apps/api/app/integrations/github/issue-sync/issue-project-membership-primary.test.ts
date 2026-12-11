import { describe, expect, it } from "vitest";
import { chooseSourcePrimaryProject } from "./issue-project-membership-service";

describe("native primary Project reconciliation", () => {
  it("keeps the native move until the original actor's provider membership receipt", () => {
    expect(
      chooseSourcePrimaryProject("local-new", ["old"], ["old"], true, true)
    ).toBe("local-new");
  });
  it("preserves a deliberately projectless native ISS when plural source memberships did not change", () => {
    expect(
      chooseSourcePrimaryProject(
        null,
        ["secondary"],
        ["secondary"],
        true,
        false
      )
    ).toBeNull();
  });
  it("preserves an existing native primary outside the mirrored source memberships", () => {
    expect(
      chooseSourcePrimaryProject(
        "native-project",
        ["a"],
        ["a", "b"],
        true,
        false
      )
    ).toBe("native-project");
  });
  it("updates the primary after an external removal and retains every other membership separately", () => {
    expect(
      chooseSourcePrimaryProject("a", ["a", "b"], ["b", "c"], true, false)
    ).toBe("b");
  });
  it("chooses a deterministic native primary during initial source import", () => {
    expect(chooseSourcePrimaryProject(null, [], ["b", "a"], false, false)).toBe(
      "a"
    );
  });
  it("clears the source-owned primary after its last external membership is removed", () => {
    expect(chooseSourcePrimaryProject("a", ["a"], [], true, false)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  isComputeTargetOwnedByViewer,
  toMintingApiOrigin,
} from "./compute-target.ts";

describe("toMintingApiOrigin", () => {
  it("reduces a configured URL to the bare origin both transports state", () => {
    expect(toMintingApiOrigin("https://api.origin-a.test/some/base/")).toBe(
      "https://api.origin-a.test"
    );
  });

  it.each([undefined, "", "api.origin-a.test"])(
    "states nothing for %j, so the sender omits the field",
    (value) => {
      expect(toMintingApiOrigin(value)).toBeUndefined();
    }
  );
});

describe("isComputeTargetOwnedByViewer", () => {
  it("treats an absent ownerName as viewer-owned", () => {
    expect(isComputeTargetOwnedByViewer({})).toBe(true);
  });

  it("treats a populated ownerName as not viewer-owned", () => {
    expect(isComputeTargetOwnedByViewer({ ownerName: "Someone Else" })).toBe(
      false
    );
  });
});

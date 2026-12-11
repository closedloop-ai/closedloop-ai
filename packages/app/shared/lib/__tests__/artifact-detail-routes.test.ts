import { describe, expect, it } from "vitest";
import { getBranchRoute, getSessionRoute } from "../artifact-detail-routes";

describe("artifact detail routes (ISS-15115)", () => {
  it("routes a branch and a session to their detail pages, encoding the id", () => {
    expect(getBranchRoute("feat/a b")).toBe("/branches/feat%2Fa%20b");
    expect(getSessionRoute("s 1")).toBe("/sessions/s%201");
  });
});

import { ArtifactDetailTab } from "@repo/api/src/types/artifact-detail-tab";
import { BRANCH_DETAIL_TAB_PARAM } from "@repo/api/src/types/notification-routes";
import { describe, expect, it } from "vitest";
import {
  desktopBranchDetailHref,
  desktopBranchSessionsHref,
} from "../branch-hrefs";

describe("desktopBranchDetailHref", () => {
  it("builds an unprefixed branch-detail path the port Link resolves", () => {
    expect(desktopBranchDetailHref({ id: "b-1" })).toBe("/branches/b-1");
  });

  it("encodes ids containing path separators", () => {
    expect(desktopBranchDetailHref({ id: "owner/repo::feat/x" })).toBe(
      "/branches/owner%2Frepo%3A%3Afeat%2Fx"
    );
  });
});

describe("desktopBranchSessionsHref", () => {
  const SESSIONS_TAB = `${BRANCH_DETAIL_TAB_PARAM}=${ArtifactDetailTab.Sessions}`;

  it("appends the canonical Sessions tab to the branch-detail path", () => {
    expect(desktopBranchSessionsHref({ id: "b-1" })).toBe(
      `/branches/b-1?${SESSIONS_TAB}`
    );
  });

  it("encodes the branch id the same way the Name link does", () => {
    const id = "owner%2Fweb::feature";
    expect(desktopBranchSessionsHref({ id })).toBe(
      `${desktopBranchDetailHref({ id })}?${SESSIONS_TAB}`
    );
    expect(desktopBranchSessionsHref({ id })).toBe(
      `/branches/owner%252Fweb%3A%3Afeature?${SESSIONS_TAB}`
    );
  });
});

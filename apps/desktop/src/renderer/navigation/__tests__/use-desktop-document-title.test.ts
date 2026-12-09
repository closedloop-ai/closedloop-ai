import { describe, expect, it } from "vitest";
import { NavId } from "../route-table";
import { resolveDesktopDocumentTitle } from "../use-desktop-document-title";

const NO_DETAIL = {
  detailBranchId: null,
  detailSessionId: null,
  detailTitle: null,
};

describe("ISS-5574: resolveDesktopDocumentTitle", () => {
  it("names the two list surfaces", () => {
    expect(
      resolveDesktopDocumentTitle({ ...NO_DETAIL, routeNavId: NavId.Sessions })
    ).toBe("Sessions");
    expect(
      resolveDesktopDocumentTitle({ ...NO_DETAIL, routeNavId: NavId.Branches })
    ).toBe("Branches");
  });

  it("names a detail after its record, not after its section", () => {
    expect(
      resolveDesktopDocumentTitle({
        detailBranchId: null,
        detailSessionId: "ses-1",
        detailTitle: "closedloop-ai-iss-5273",
        routeNavId: null,
      })
    ).toBe("closedloop-ai-iss-5273");
    expect(
      resolveDesktopDocumentTitle({
        detailBranchId: "br-1",
        detailSessionId: null,
        detailTitle: "kaitoc/preauth-onboarding-flow",
        routeNavId: null,
      })
    ).toBe("kaitoc/preauth-onboarding-flow");
  });

  it("falls back to the honest kind while a record is unresolved", () => {
    expect(
      resolveDesktopDocumentTitle({
        detailBranchId: null,
        detailSessionId: "ses-1",
        detailTitle: null,
        routeNavId: null,
      })
    ).toBe("Session");
    expect(
      resolveDesktopDocumentTitle({
        detailBranchId: "br-1",
        detailSessionId: null,
        detailTitle: null,
        routeNavId: null,
      })
    ).toBe("Branch");
  });

  it("leaves every other surface's title alone", () => {
    for (const routeNavId of [
      NavId.Dashboard,
      NavId.Agents,
      NavId.Insights,
      NavId.Settings,
    ]) {
      expect(
        resolveDesktopDocumentTitle({ ...NO_DETAIL, routeNavId })
      ).toBeNull();
    }
  });

  it("stays silent on a non-nav route that borrows the default nav id", () => {
    expect(
      resolveDesktopDocumentTitle({ ...NO_DETAIL, routeNavId: null })
    ).toBeNull();
  });
});

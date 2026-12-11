import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DetailCommentsTopbarAction } from "../detail-comments-topbar-action";

const { route } = vi.hoisted(() => ({
  route: { tab: "sessions" },
}));

vi.mock(
  "@repo/app/shared/components/artifact-detail-shell/use-artifact-detail-tab-route",
  () => ({
    useArtifactDetailTabRoute: () => ({ activeTab: route.tab }),
  })
);

const HIDE = "Hide comments rail";

function renderAction(ids: { branchId?: string; sessionId?: string }) {
  render(
    <DetailCommentsTopbarAction
      branchCommentsControl={{
        onOpenChange: vi.fn(),
        open: true,
        toggleRef: createRef(),
      }}
      branchId={ids.branchId ?? null}
      sessionId={ids.sessionId ?? null}
    />
  );
  return screen.queryByRole("button", { name: HIDE });
}

describe("DetailCommentsTopbarAction (ISS-12300 D3)", () => {
  afterEach(() => {
    globalThis.localStorage.clear();
    route.tab = ArtifactDetailTab.Sessions;
  });

  it.each([
    [ArtifactDetailTab.Sessions, true],
    [ArtifactDetailTab.Details, false],
  ])("shows the Session button on the %s tab: %s", (tab, shown) => {
    route.tab = tab;
    expect(renderAction({ sessionId: "s-1" }) !== null).toBe(shown);
  });

  it.each([
    [ArtifactDetailTab.Artifact, true],
    [ArtifactDetailTab.Sessions, true],
    [ArtifactDetailTab.Details, false],
  ])("shows the Branch button on the %s tab: %s", (tab, shown) => {
    route.tab = tab;
    expect(renderAction({ branchId: "b-1" }) !== null).toBe(shown);
  });

  it("the Branch button names no controlled element", () => {
    route.tab = ArtifactDetailTab.Artifact;
    expect(
      renderAction({ branchId: "b-1" })?.hasAttribute("aria-controls")
    ).toBe(false);
  });
});

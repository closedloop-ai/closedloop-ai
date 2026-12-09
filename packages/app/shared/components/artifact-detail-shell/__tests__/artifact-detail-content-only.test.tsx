// @vitest-environment jsdom
import { ArtifactDetailContentOnly } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-content-only";
import { ArtifactDetailShell } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

function Shell({ activeTab }: { activeTab: ArtifactDetailTab }) {
  return (
    <ArtifactDetailShell
      activeTab={activeTab}
      belowTabs={<p>below tabs</p>}
      comments={<aside>comments rail</aside>}
      headerEnd={<button type="button">header end</button>}
      onActiveTabChange={vi.fn()}
      panels={{
        [ArtifactDetailTab.Artifact]: <p>artifact body</p>,
        [ArtifactDetailTab.Details]: <p>details body</p>,
      }}
      tabs={[ArtifactDetailTab.Artifact, ArtifactDetailTab.Details]}
    />
  );
}

describe("ArtifactDetailShell inside ArtifactDetailContentOnly", () => {
  it("draws only the artifact body, whatever tab the host asks for", () => {
    render(
      <ArtifactDetailContentOnly>
        <Shell activeTab={ArtifactDetailTab.Details} />
      </ArtifactDetailContentOnly>
    );

    expect(screen.getByText("artifact body")).toBeTruthy();
    expect(screen.queryByText("details body")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByText("comments rail")).toBeNull();
    expect(screen.queryByText("header end")).toBeNull();
    expect(screen.queryByText("below tabs")).toBeNull();
  });

  it("keeps the tabs, comments rail and header outside the provider", () => {
    render(<Shell activeTab={ArtifactDetailTab.Artifact} />);

    expect(screen.getByRole("tablist")).toBeTruthy();
    expect(screen.getByText("comments rail")).toBeTruthy();
    expect(screen.getByText("header end")).toBeTruthy();
    expect(screen.getByText("below tabs")).toBeTruthy();
  });
});

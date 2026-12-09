import { ArtifactDetailContentOnly } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-content-only";
import {
  ArtifactDetailShell,
  type ArtifactDetailShellProps,
} from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";

const TABS = [ArtifactDetailTab.Artifact, ArtifactDetailTab.Details] as const;
const IDENTITY = '[data-slot="artifact-detail-identity"]';
const SUBTITLE = "fixtures/long/definition/path.md";

const IDENTITY_PROPS = {
  headerEyebrow: <span>Eyebrow fixture</span>,
  headerSubtitle: SUBTITLE,
  headerTitle: "Title fixture",
  headerTitleAdornment: <span>Badge fixture</span>,
} satisfies Partial<ArtifactDetailShellProps<(typeof TABS)[number]>>;

function Host(props: Partial<ArtifactDetailShellProps<(typeof TABS)[number]>>) {
  const [activeTab, setActiveTab] = useState<ArtifactDetailTab>(
    ArtifactDetailTab.Artifact
  );
  return (
    <ArtifactDetailShell
      activeTab={activeTab}
      onActiveTabChange={setActiveTab}
      panels={{
        [ArtifactDetailTab.Artifact]: <p>artifact body</p>,
        [ArtifactDetailTab.Details]: <p>details body</p>,
      }}
      tabs={TABS}
      {...props}
    />
  );
}

const FULL_IDENTITY_TEXT = `Eyebrow fixtureTitle fixtureBadge fixture${SUBTITLE}`;

function identityText(): string | null {
  return document.querySelector(IDENTITY)?.textContent ?? null;
}

describe("ArtifactDetailShell identity slots", () => {
  it("draws all four parts above the tab bar on every tab", async () => {
    render(<Host {...IDENTITY_PROPS} />);
    expect(identityText()).toBe(FULL_IDENTITY_TEXT);
    expect(screen.getByText(SUBTITLE)).toHaveAttribute("title", SUBTITLE);
    const identity = document.querySelector(IDENTITY);
    const tabList = screen.getByRole("tablist");
    expect(identity?.compareDocumentPosition(tabList)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );

    await userEvent.click(
      screen.getByRole("tab", {
        name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Details],
      })
    );
    expect(screen.getByText("details body")).toBeInTheDocument();
    expect(identityText()).toBe(FULL_IDENTITY_TEXT);
  });

  it("keeps the title out of the heading outline", () => {
    render(<Host {...IDENTITY_PROPS} />);
    expect(
      screen.queryByRole("heading", { name: "Title fixture" })
    ).not.toBeInTheDocument();
    expect(screen.getByText("Title fixture").tagName).toBe("P");
  });

  it("draws no identity block when the host fills no part", () => {
    render(<Host />);
    expect(document.querySelector(IDENTITY)).toBeNull();
  });

  it("draws the parts a host fills and only those", () => {
    render(<Host headerTitle="Title fixture" />);
    const identity = document.querySelector(IDENTITY);
    expect(identity?.textContent).toBe("Title fixture");
  });

  it("leaves the identity out of a content-only mount", () => {
    render(
      <ArtifactDetailContentOnly>
        <Host {...IDENTITY_PROPS} />
      </ArtifactDetailContentOnly>
    );
    expect(document.querySelector(IDENTITY)).toBeNull();
    expect(screen.getByText("artifact body")).toBeInTheDocument();
  });
});

import { resolutionLabel } from "@repo/api/src/types/component-resolution";
import {
  DetailsTabGroupId,
  detailsTabGroupSelector,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "../../../lib/agent-component-authors";
import { HARNESS_META, kindMeta } from "../../../lib/component-meta";
import { agentDetailSource, makeDetail } from "../agent-component-fixtures";
import { AgentDetail } from "../agent-detail";
import { AGENT_DETAIL_FIELD_LABELS } from "../agent-detail-details";

const AGENT_DETAILS_GROUP = detailsTabGroupSelector(
  DetailsTabGroupId.AgentDetails
);
const FRAMED_CANVAS = '[data-artifact-frame="framed"]';
const SHELL_IDENTITY = '[data-slot="artifact-detail-identity"]';

function renderDetail(
  detail: ReturnType<typeof makeDetail>,
  initialPath = "/agents/detail"
) {
  const nav = createMemoryNavigation({ initialPath });
  render(
    <AppCoreStoryProviders>
      <NavigationProvider adapter={nav.adapter}>
        <AgentComponentsDataSourceProvider
          dataSource={agentDetailSource(detail)}
        >
          <AgentDetail backHref="/acme/agents" slug={detail.id} />
        </AgentComponentsDataSourceProvider>
      </NavigationProvider>
    </AppCoreStoryProviders>
  );
  return nav;
}

describe("AgentDetail on the shared detail shell", () => {
  it("draws Details through the shared sections, one row per present property", async () => {
    const detail = makeDetail({
      properties: {
        path: ".claude/agents/orchestrator.md",
        format: "md",
        model: "opus",
        allowedTools: ["Read", "Bash"],
      },
    });
    renderDetail(detail, "/agents/detail?tab=details");

    const group = await waitForElement(AGENT_DETAILS_GROUP);
    expect(
      within(group).getByText(AGENT_DETAIL_FIELD_LABELS.type)
    ).toBeInTheDocument();
    expect(
      within(group).getByText(kindMeta(detail.kind).label)
    ).toBeInTheDocument();
    expect(within(group).getByText("opus")).toBeInTheDocument();
    expect(within(group).getByText("Read")).toBeInTheDocument();
    expect(
      within(group).queryByText(AGENT_DETAIL_FIELD_LABELS.maxConcurrency)
    ).toBeNull();
    const common = document.querySelector(
      detailsTabGroupSelector(DetailsTabGroupId.ArtifactDetails)
    );
    expect(common).not.toBeNull();
    expect(
      within(common as HTMLElement).getByText(AGENT_COMPONENT_AUTHORS_LABEL)
    ).toBeInTheDocument();
  });

  it.each([
    { authors: ["bob"], shown: "bob" },
    { authors: [], shown: "\u2014" },
  ])(
    "keeps the shipped Authors cell for $authors",
    async ({ authors, shown }) => {
      const detail = makeDetail({ collaborators: authors });
      renderDetail(detail, "/agents/detail?tab=details");

      const common = await waitForElement(
        detailsTabGroupSelector(DetailsTabGroupId.ArtifactDetails)
      );
      expect(
        within(common).getByText(AGENT_COMPONENT_AUTHORS_LABEL)
      ).toBeInTheDocument();
      expect(within(common).getByText(shown)).toBeInTheDocument();
    }
  );

  it("puts only the Artifact body on the framed canvas; Details is flat (Nerys Applethwaite, 2026-11-30)", async () => {
    const user = userEvent.setup();
    const detail = makeDetail();
    renderDetail(detail);

    const artifact = await waitForElement(FRAMED_CANVAS);
    expect(artifact).toHaveAttribute("aria-label", kindMeta(detail.kind).label);
    await user.click(screen.getByRole("tab", { name: "Details" }));
    const details = await waitForElement(AGENT_DETAILS_GROUP);
    expect(details.closest(FRAMED_CANVAS)).toBeNull();
  });
});

describe("AgentDetail header on the shared shell", () => {
  it.each([
    "/agents/detail",
    "/agents/detail?tab=details",
    "/agents/detail?tab=sessions",
  ])("draws name, kind and harness, badge and path at %s", async (path) => {
    const detail = makeDetail();
    renderDetail(detail, path);

    const identity = await waitForElement(SHELL_IDENTITY);
    const text = identity.textContent ?? "";
    expect(text).toContain(detail.name);
    expect(text).toContain(kindMeta(detail.kind).label);
    expect(text).toContain(HARNESS_META[detail.harness].label);
    expect(text).toContain(
      resolutionLabel({ resolvedState: detail.resolvedState }).label
    );
    expect(
      within(identity).getByText(detail.properties.path)
    ).toBeInTheDocument();
  });

  it("leaves the header facts out of the Artifact canvas", async () => {
    const detail = makeDetail();
    renderDetail(detail);
    await waitForElement(SHELL_IDENTITY);
    const canvasText = (await waitForElement(FRAMED_CANVAS)).textContent ?? "";
    expect(canvasText).not.toContain(detail.properties.path);
    expect(canvasText).not.toContain(HARNESS_META[detail.harness].label);
    expect(canvasText).not.toContain(
      resolutionLabel({ resolvedState: detail.resolvedState }).label
    );
  });

  it("titles the Details group with the Details tab label", async () => {
    renderDetail(makeDetail(), "/agents/detail?tab=details");
    const group = await waitForElement(AGENT_DETAILS_GROUP);
    expect(
      within(group).getByRole("heading", {
        name: ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Details],
      })
    ).toBeInTheDocument();
  });
});

function waitForElement(selector: string): Promise<HTMLElement> {
  return waitFor(() => {
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) {
      throw new Error(`${selector} has not rendered`);
    }
    return element;
  });
}

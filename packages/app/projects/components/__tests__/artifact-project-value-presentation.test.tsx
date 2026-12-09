import {
  ArtifactProjectPresentation,
  ArtifactProjectValue,
} from "@repo/app/projects/components/artifact-project-value";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";

const ARTIFACT_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const PROJECT_NAME = "Platform Core Infrastructure and Developer Tooling";
const WHITESPACE_PATTERN = /\s+/;

describe("ArtifactProjectValue — the trigger's box per presentation", () => {
  it("lets a grid cell's trigger shrink, so its name can ellipsise", () => {
    const classes = triggerClasses(ArtifactProjectPresentation.Cell);

    expect(classes).toContain("min-w-0");
    expect(classes).toContain("max-w-full");
    expect(classes).not.toContain("shrink-0");
    expect(classes).not.toContain("w-auto");
  });

  it("keeps the Details row on the box it shipped with", () => {
    const classes = triggerClasses(ArtifactProjectPresentation.Details);

    expect(classes).toContain("w-auto");
    expect(classes).toContain("h-auto");
  });

  it("keeps the card's trigger at a touch height", () => {
    const classes = triggerClasses(ArtifactProjectPresentation.Card);

    expect(classes).not.toContain("h-auto");
    expect(classes).toContain("min-w-0");
  });

  it("drops the folder glyph in a grid cell, so the field reads the same either way", () => {
    renderValue(ArtifactProjectPresentation.Cell);
    expect(iconCount()).toBe(0);

    screen.getByRole("combobox");
  });

  it("keeps the folder glyph on the Details row", () => {
    renderValue(ArtifactProjectPresentation.Details);
    expect(iconCount()).toBe(1);
  });

  it("keeps the grid tooltip out of the picker’s Escape path", async () => {
    renderValue(ArtifactProjectPresentation.Cell);
    const user = userEvent.setup();
    const trigger = screen.getByRole("combobox");
    const tooltipTrigger = trigger.closest('[data-slot="tooltip-trigger"]');

    await user.tab();
    expect(trigger).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent(PROJECT_NAME);
    await user.keyboard("{Enter}");

    const search = await screen.findByPlaceholderText("Search projects…");
    await waitFor(() => expect(search).toHaveFocus());
    expect(tooltipTrigger).toHaveAttribute("data-state", "closed");
    await user.keyboard("{Escape}");

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });
});

function renderValue(presentation: ArtifactProjectPresentation): void {
  render(
    <AppCoreStoryProviders
      apiRoutes={[{ method: "GET", path: "/projects", respond: () => [] }]}
    >
      <ArtifactProjectValue
        artifactId={ARTIFACT_ID}
        presentation={presentation}
        projectId={PROJECT_ID}
        projectName={PROJECT_NAME}
      />
    </AppCoreStoryProviders>
  );
}

function triggerClasses(
  presentation: ArtifactProjectPresentation
): readonly string[] {
  renderValue(presentation);
  return screen.getByRole("combobox").className.split(WHITESPACE_PATTERN);
}

function iconCount(): number {
  return screen.getByRole("combobox").querySelectorAll("svg").length;
}

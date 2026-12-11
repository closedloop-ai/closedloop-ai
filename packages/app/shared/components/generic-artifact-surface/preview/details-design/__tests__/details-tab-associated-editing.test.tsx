// @vitest-environment jsdom

import {
  DETAILS_DESIGN_HOST,
  DetailsPriorityEditorHost,
} from "@repo/app/documents/components/details-design/details-design-preview-host";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  type LinkedArtifactsEditing,
  LinkedArtifactsEditingContext,
} from "../../components/linked-artifacts-editing";
import { documentDetailsTabConfig } from "../details-tab-fixtures";
import {
  type DetailsTabConfig,
  DetailsTabGroupId,
  detailsTabGroupSelector,
} from "../details-tab-model";
import {
  DETAILS_TAB_ASSOCIATED_TITLE,
  DetailsTabSections,
} from "../details-tab-sections";

const ADD_CONTROL_NAME = "Fixture: add control";
const UNAVAILABLE = "Fixture: links unavailable";
const EDITING: LinkedArtifactsEditing = {
  addControl: <button aria-label={ADD_CONTROL_NAME} type="button" />,
  onRemove: () => undefined,
  pendingLinkIds: new Set(),
};

describe("Details tab Associated artifacts with inline editing (ISS-12860)", () => {
  it("draws the section with its add control when there is nothing linked yet", () => {
    renderDetailsTab(withLinked({ linked: [] }), EDITING);

    const section = associatedSection();
    expect(section).not.toBeNull();
    expect(
      within(section as HTMLElement).getByRole("button", {
        name: ADD_CONTROL_NAME,
      })
    ).toBeInTheDocument();
    expect(
      within(section as HTMLElement).getByRole("heading", { level: 2 })
    ).toHaveTextContent(DETAILS_TAB_ASSOCIATED_TITLE);
  });

  it("leaves the empty section out when the host offers no editing", () => {
    renderDetailsTab(withLinked({ linked: [] }), null);

    expect(associatedSection()).toBeNull();
  });

  it("leaves the empty section out when the host's editing has no add control", () => {
    renderDetailsTab(withLinked({ linked: [] }), {
      ...EDITING,
      addControl: null,
    });

    expect(associatedSection()).toBeNull();
  });

  it("keeps the unavailable text and offers no add control when the read failed", () => {
    renderDetailsTab(
      withLinked({ linked: [], linkedUnavailable: UNAVAILABLE }),
      EDITING
    );

    const section = associatedSection();
    expect(section).toHaveTextContent(UNAVAILABLE);
    expect(screen.queryByRole("button", { name: ADD_CONTROL_NAME })).toBeNull();
  });
});

function withLinked(
  base: Pick<DetailsTabConfig["base"], "linked" | "linkedUnavailable">
): DetailsTabConfig {
  const config = documentDetailsTabConfig(DETAILS_DESIGN_HOST);
  return { ...config, base: { ...config.base, ...base } };
}

function renderDetailsTab(
  config: DetailsTabConfig,
  editing: LinkedArtifactsEditing | null
) {
  return render(
    <LinkedArtifactsEditingContext.Provider value={editing}>
      <TooltipProvider>
        <DetailsTabSections
          config={config}
          priorityEditor={DetailsPriorityEditorHost}
        />
      </TooltipProvider>
    </LinkedArtifactsEditingContext.Provider>
  );
}

function associatedSection(): Element | null {
  return document.querySelector(
    detailsTabGroupSelector(DetailsTabGroupId.Associated)
  );
}

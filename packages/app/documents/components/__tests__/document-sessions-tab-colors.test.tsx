import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { prd830SessionsResponse } from "../../../test/fixtures/document-sessions/prd-830-sessions";
import { DOCUMENT_SESSION_GROUP_LABELS } from "../../lib/document-session-contribution";
import { DocumentSessionsPanel } from "../document-sessions-tab";

const CONTRIBUTING_SOFT = "--bq-session-contributing-soft";
const RELATED_SOFT = "--bq-session-related-soft";
const TINT_TOKEN_RE = /var\((--[a-z-]+)/;

function renderPanel() {
  render(
    <AppCoreStoryProviders>
      <DocumentSessionsPanel
        data={prd830SessionsResponse}
        isError={false}
        isLoading={false}
        onRetry={vi.fn()}
      />
    </AppCoreStoryProviders>
  );
}

function legendEntry(label: string) {
  return screen.getByText(label, { selector: ".bq-lg-name" }).closest(".bq-lg");
}

describe("Sessions tab colours", () => {
  it("names both groups, marking only the ones the window draws", () => {
    renderPanel();
    expect(
      legendEntry(DOCUMENT_SESSION_GROUP_LABELS.contributing)
    ).toHaveAttribute("data-in-view", "false");
    expect(legendEntry(DOCUMENT_SESSION_GROUP_LABELS.related)).toHaveAttribute(
      "data-in-view",
      "true"
    );
  });

  it("marks a group in view once the window reaches its bars", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole("radio", { name: "12h timeline scale" }));

    expect(
      legendEntry(DOCUMENT_SESSION_GROUP_LABELS.contributing)
    ).toHaveAttribute("data-in-view", "true");
  });

  it("tints every bubble with its session group's light variant", () => {
    renderPanel();
    const tints = [...document.querySelectorAll<HTMLElement>(".st-bubble")].map(
      (bubble) => bubble.style.getPropertyValue("--st-tint")
    );
    expect(tints.length).toBeGreaterThan(0);
    for (const tint of tints) {
      expect([CONTRIBUTING_SOFT, RELATED_SOFT]).toContain(
        TINT_TOKEN_RE.exec(tint)?.[1]
      );
    }
  });
});

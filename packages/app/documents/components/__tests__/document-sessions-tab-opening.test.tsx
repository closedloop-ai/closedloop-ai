import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TIMELINE_VISIBLE_COLUMNS } from "../../../shared/lib/timeline-column-clock";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { prd830SessionsResponse } from "../../../test/fixtures/document-sessions/prd-830-sessions";
import { DocumentSessionsPanel } from "../document-sessions-tab";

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

function latestWindowPosition() {
  const slider = screen.getByRole<HTMLInputElement>("slider", {
    name: "Sessions",
  });
  return {
    expected: Number(slider.max) - (TIMELINE_VISIBLE_COLUMNS - 1),
    totalColumns: Number(slider.max) + 1,
    value: Number(slider.value),
  };
}

describe("Sessions tab timeline opening position", () => {
  it("opens on the newest columns", () => {
    renderPanel();
    const { expected, totalColumns, value } = latestWindowPosition();
    expect(totalColumns).toBeGreaterThan(TIMELINE_VISIBLE_COLUMNS);
    expect(value).toBe(expected);
  });

  it("lands on the newest columns again after a scale change", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole("radio", { name: "5m timeline scale" }));

    const { expected, totalColumns, value } = latestWindowPosition();
    expect(totalColumns).toBeGreaterThan(TIMELINE_VISIBLE_COLUMNS);
    expect(value).toBe(expected);
  });
});

import { BranchMetricDisclosure } from "@repo/api/src/types/branch-metrics";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ATTRIBUTED_SESSION_COST_LABEL } from "../../../shared/components/session-cost/session-cost-summary";
import { TIMELINE_UNAVAILABLE_VALUE } from "../../../shared/components/sessions-timeline/pr-activity-timeline-evidence";
import { formatCostPrecise } from "../../../shared/lib/format-utils";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import {
  PRD_830_ARTIFACT,
  prd830AttributedSessionsResponse,
  prd830CostBreakdown,
  prd830PartialCostResponse,
} from "../../../test/fixtures/document-sessions/prd-830-cost-shares";
import { prd830SessionsResponse } from "../../../test/fixtures/document-sessions/prd-830-sessions";
import { DocumentSessionsPanel } from "../document-sessions-tab";

function renderPanel(
  props: Partial<Parameters<typeof DocumentSessionsPanel>[0]> = {}
) {
  return render(
    <AppCoreStoryProviders>
      <DocumentSessionsPanel
        data={prd830AttributedSessionsResponse}
        isError={false}
        isLoading={false}
        onRetry={vi.fn()}
        {...props}
      />
    </AppCoreStoryProviders>
  );
}

function costCard() {
  return screen
    .getByText(ATTRIBUTED_SESSION_COST_LABEL)
    .closest(".bq-cost-summary");
}

describe("Sessions tab cost card (ISS-14566, ISS-14617)", () => {
  it("leads with the document's attributed cost and states the sessions' estimated cost", () => {
    renderPanel();
    const card = costCard();
    expect(card).not.toBeNull();
    const attributed =
      prd830AttributedSessionsResponse.detail.attributedCostUsd ?? 0;
    const estimated = prd830SessionsResponse.detail.sessions.reduce(
      (sum, session) => sum + (session.estimatedCostUsd ?? 0),
      0
    );
    expect(card).toHaveTextContent(formatCostPrecise(attributed));
    expect(card).toHaveTextContent(formatCostPrecise(estimated));
    expect(card).toHaveTextContent("19 sessions");
  });

  it("marks both figures when a session has no cost data", () => {
    renderPanel({ data: prd830PartialCostResponse });
    const attributed = prd830PartialCostResponse.detail.attributedCostUsd ?? 0;
    const estimated = prd830PartialCostResponse.detail.sessions.reduce(
      (sum, session) => sum + (session.estimatedCostUsd ?? 0),
      0
    );
    const card = costCard();
    expect(card).toHaveTextContent(`${formatCostPrecise(attributed)}*`);
    expect(card).toHaveTextContent(`${formatCostPrecise(estimated)}*`);
    expect(card).toHaveTextContent(BranchMetricDisclosure.CostIncomplete);
  });

  it("explains no asterisk when every session has cost data", () => {
    renderPanel();
    expect(costCard()).not.toHaveTextContent(
      BranchMetricDisclosure.CostIncomplete
    );
  });

  it("states the whole cost alone for an org that does not attribute", () => {
    renderPanel({ data: prd830SessionsResponse });
    expect(screen.queryByText(ATTRIBUTED_SESSION_COST_LABEL)).toBeNull();
  });

  it("totals the sessions it counts, without attribution, not the contributing-only document total", () => {
    renderPanel({ data: prd830SessionsResponse });
    const sessions = prd830SessionsResponse.detail.sessions;
    const all = sessions.reduce(
      (sum, session) => sum + (session.estimatedCostUsd ?? 0),
      0
    );
    const card = document.querySelector(".bq-cost-summary");
    expect(card).toHaveTextContent(formatCostPrecise(all));
    expect(card).toHaveTextContent(`${sessions.length} sessions`);
    expect(card).not.toHaveTextContent(
      formatCostPrecise(prd830SessionsResponse.detail.attributedCostUsd ?? 0)
    );
  });

  it("keeps the estimated cost when the attributed total cannot be read", () => {
    renderPanel({
      data: {
        ...prd830AttributedSessionsResponse,
        detail: {
          ...prd830AttributedSessionsResponse.detail,
          attributedCostUsd: null,
        },
      },
    });
    const estimated = prd830AttributedSessionsResponse.detail.sessions.reduce(
      (sum, session) => sum + (session.estimatedCostUsd ?? 0),
      0
    );
    expect(costCard()).toHaveTextContent(formatCostPrecise(estimated));
  });

  it("reads the estimated cost as unavailable, not $0, when no session has cost data", () => {
    renderPanel({
      data: {
        ...prd830AttributedSessionsResponse,
        detail: {
          ...prd830AttributedSessionsResponse.detail,
          sessions: prd830AttributedSessionsResponse.detail.sessions.map(
            (session) => ({ ...session, estimatedCostUsd: null })
          ),
        },
      },
    });
    const card = costCard();
    expect(card).toHaveTextContent(TIMELINE_UNAVAILABLE_VALUE);
    expect(card).not.toHaveTextContent(`${formatCostPrecise(0)}*`);
  });

  it("opens no breakdown without stored shares", () => {
    renderPanel();
    expect(costCard()?.tagName).toBe("DIV");
  });

  it("narrows the card and its breakdown with the group toggle", async () => {
    const user = userEvent.setup();
    renderPanel({ costBreakdown: prd830CostBreakdown });
    await user.click(
      within(screen.getByRole("radiogroup", { name: "Sessions" })).getByRole(
        "radio",
        { name: "Contributing only 3" }
      )
    );
    const card = screen.getByRole("button", {
      name: COST_CARD_NAME,
    });
    expect(card).toHaveTextContent("3 sessions");
    await user.click(card);
    const sessionRows = await screen.findAllByRole("button", {
      expanded: false,
    });
    const sessionLabels = sessionRows
      .map((row) => row.textContent ?? "")
      .filter((text) => text.startsWith("SES-"));
    expect(sessionLabels).toHaveLength(3);
    const current = document.querySelector('[aria-current="true"]');
    expect(current).toHaveTextContent(PRD_830_ARTIFACT.label);
  });
});

const COST_CARD_NAME = /Attributed session cost/;

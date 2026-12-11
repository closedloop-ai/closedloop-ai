import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { LIST_SUMMARY_LOADING_DETAIL } from "@repo/app/shared/lib/list-summary-loading-detail";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { summaryBandRankProbe } from "../../../shared/testing/summary-band-rank-probe";
import {
  DOCUMENTS_SUMMARY_CARD_LABELS,
  DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS,
  DocumentsSummaryCardId,
  DocumentsSummaryUnavailableReason,
} from "../../lib/documents-summary-cards";
import {
  DOCUMENTS_SUMMARY_REGION_LABEL,
  DocumentsSummaryCards,
} from "../documents-summary-cards";

const SUMMARY: DocumentListSummary = {
  total: 1234,
  producedByAgentSessions: 817,
  updatedInWindow: 46,
  neverEdited: 213,
  windowDays: 7,
};

const ZERO_SUMMARY: DocumentListSummary = {
  total: 0,
  producedByAgentSessions: 0,
  updatedInWindow: 0,
  neverEdited: 0,
  windowDays: 7,
};

function renderBand(
  props: Partial<Parameters<typeof DocumentsSummaryCards>[0]> = {}
) {
  return render(
    <DocumentsSummaryCards
      isLoading={false}
      summary={SUMMARY}
      unavailableReason={undefined}
      {...props}
    />
  );
}

describe("DocumentsSummaryCards", () => {
  it("names the band as one region so four numbers are not four orphans", () => {
    renderBand();

    expect(
      screen.getByRole("region", {
        name: exactName(DOCUMENTS_SUMMARY_REGION_LABEL),
      })
    ).toBeTruthy();
  });

  it("renders every count under its own label when settled", () => {
    renderBand();

    for (const label of Object.values(DOCUMENTS_SUMMARY_CARD_LABELS)) {
      expect(screen.getByText(label, { exact: true })).toBeTruthy();
    }
    expect(screen.getByText("1,234", { exact: true })).toBeTruthy();
    expect(screen.getByText("817", { exact: true })).toBeTruthy();
    expect(screen.getByText("46", { exact: true })).toBeTruthy();
    expect(screen.getByText("213", { exact: true })).toBeTruthy();
  });

  it("states a measured zero as a real zero", () => {
    renderBand({ summary: ZERO_SUMMARY });

    expect(screen.getAllByText("0", { exact: true })).toHaveLength(4);
    expect(screen.queryByText(KPI_NO_VALUE)).toBeNull();
    expect(screen.queryByText(LIST_SUMMARY_LOADING_DETAIL)).toBeNull();
  });

  it("states NO number while loading, and says the row is loading", () => {
    renderBand({ isLoading: true, summary: undefined });

    for (const label of Object.values(DOCUMENTS_SUMMARY_CARD_LABELS)) {
      expect(screen.getByText(label, { exact: true })).toBeTruthy();
    }
    expect(screen.queryByText("0", { exact: true })).toBeNull();
    expect(screen.queryByText(KPI_NO_VALUE)).toBeNull();
    expect(
      screen.getAllByText(LIST_SUMMARY_LOADING_DETAIL).length
    ).toBeGreaterThan(0);
  });

  it("keeps a previous payload out of the band while a new scope loads", () => {
    renderBand({ isLoading: true, summary: SUMMARY });

    expect(screen.queryByText("1,234", { exact: true })).toBeNull();
    expect(
      screen.getAllByText(LIST_SUMMARY_LOADING_DETAIL).length
    ).toBeGreaterThan(0);
  });

  it("withdraws the numbers but keeps every card when the read failed", () => {
    renderBand({
      summary: undefined,
      unavailableReason: DocumentsSummaryUnavailableReason.ReadFailed,
    });

    for (const label of Object.values(DOCUMENTS_SUMMARY_CARD_LABELS)) {
      expect(screen.getByText(label, { exact: true })).toBeTruthy();
    }
    expect(screen.getAllByText(KPI_NO_VALUE)).toHaveLength(4);
    expect(screen.queryByText("0", { exact: true })).toBeNull();
    expect(
      screen.getAllByText(
        DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS[
          DocumentsSummaryUnavailableReason.ReadFailed
        ]
      )
    ).toHaveLength(4);
  });

  it("offers each card's derivation on an accessibly-named trigger", () => {
    renderBand();

    expect(
      screen.getByRole("button", {
        name: exactName(
          `About ${DOCUMENTS_SUMMARY_CARD_LABELS[DocumentsSummaryCardId.ProducedBySessions]}`
        ),
      })
    ).toBeTruthy();
  });

  it.each([
    ["settled", { isLoading: false }],
    ["loading", { isLoading: true }],
  ])(
    "lays ONE %s strip whose every card spans the band (ISS-11494)",
    (_arm, props) => {
      const { container } = renderBand(props);
      const probe = summaryBandRankProbe(container);

      expect(probe.strips).toBe(1);
      expect(probe.cards).toBeGreaterThan(0);
      expect(probe.stretchingCards).toBe(probe.cards);
    }
  );

  it("sizes the loading strip exactly like the strip it settles into (ISS-11494)", () => {
    const loading = renderBand({ isLoading: true });
    const loadingStrip = stripClassName(loading.container);
    loading.unmount();
    const settled = renderBand();

    expect(loadingStrip).not.toBe("");
    expect(stripClassName(settled.container)).toBe(loadingStrip);
  });
});

function stripClassName(root: ParentNode): string {
  return root.querySelector("[data-density]")?.className ?? "";
}

function exactName(name: string): RegExp {
  return new RegExp(`^${name.replace(ESCAPE_PATTERN, String.raw`\$&`)}$`);
}

const ESCAPE_PATTERN = /[.*+?^${}()|[\]\\]/g;

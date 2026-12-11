// @vitest-environment jsdom

import {
  ARTIFACT_COST_PER_ARTIFACT_KEY,
  DOCUMENTS_PROTOTYPE_METRICS,
} from "@repo/app/artifacts/components/artifact-list-model";
import {
  DOCUMENT_COST_CARD_CASES,
  DOCUMENT_COST_CARD_LABELS,
  DOCUMENT_COST_CARDS_SUMMARY,
  DOCUMENT_COSTS_FIXTURES,
  documentCostCard,
  hasCostCardSkeleton,
  mountDocumentCostCards,
  settledDocumentCostCard,
} from "@repo/app/artifacts/test-fixtures/artifact-cost-cards";
import {
  DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS,
  DocumentsSummaryUnavailableReason,
} from "@repo/app/documents/lib/documents-summary-cards";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { sessionCostCoverageCaption } from "@repo/app/shared/lib/session-cost";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => api,
}));

const LABELS = [DOCUMENT_COST_CARD_LABELS.total];
const READ_FAILED =
  DOCUMENTS_SUMMARY_UNAVAILABLE_DETAILS[
    DocumentsSummaryUnavailableReason.ReadFailed
  ];

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue(DOCUMENT_COST_CARDS_SUMMARY);
});

describe("Documents cost cards", () => {
  it.each(DOCUMENT_COST_CARD_CASES)(
    "renders the $name state",
    async ({ body, total, caption }) => {
      api.post.mockResolvedValue(body);
      mountDocumentCostCards();
      const totalCard = await settledDocumentCostCard(
        DOCUMENT_COST_CARD_LABELS.total
      );
      expect(within(totalCard).getByText(total)).toBeTruthy();
      if (body.coverage) {
        expect(
          within(totalCard).queryByText(
            sessionCostCoverageCaption({
              measuredCount: body.coverage.measuredDocumentCount,
              populationCount: body.coverage.documentCount,
            })
          ) !== null
        ).toBe(caption !== undefined);
      }
      if (caption) {
        expect(within(totalCard).getByText(caption)).toBeTruthy();
      }
      expect(within(totalCard).queryByText(READ_FAILED)).toBeNull();
    }
  );

  it("never renders an all-unknown population as $0.00", async () => {
    api.post.mockResolvedValue(DOCUMENT_COSTS_FIXTURES.allUnknown);
    mountDocumentCostCards();
    for (const label of LABELS) {
      const card = await settledDocumentCostCard(label);
      expect(within(card).getByText(KPI_NO_VALUE)).toBeTruthy();
      expect(within(card).queryByText("$0.00")).toBeNull();
    }
  });

  it("skeletons the value while the cost read is in flight", async () => {
    api.post.mockReturnValue(new Promise(() => undefined));
    mountDocumentCostCards();
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    for (const label of LABELS) {
      expect(hasCostCardSkeleton(label)).toBe(true);
      expect(
        within(documentCostCard(label)).queryByText(KPI_NO_VALUE)
      ).toBeNull();
    }
  });

  it("skeletons the value while the listing read is still loading", () => {
    mountDocumentCostCards({ readLoading: true });
    for (const label of LABELS) {
      expect(hasCostCardSkeleton(label)).toBe(true);
    }
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "the cost read fails",
      arrange: () => api.post.mockRejectedValue(new Error("boom")),
      props: {},
    },
    {
      name: "the listing read fails",
      arrange: () =>
        api.post.mockResolvedValue(DOCUMENT_COSTS_FIXTURES.complete),
      props: { readError: true },
    },
  ])("states the failed read when $name", async ({ arrange, props }) => {
    arrange();
    mountDocumentCostCards(props);
    for (const label of LABELS) {
      await waitFor(() =>
        expect(
          within(documentCostCard(label)).getByText(READ_FAILED)
        ).toBeTruthy()
      );
      expect(within(documentCostCard(label)).queryByText("$4.50")).toBeNull();
      expect(documentCostCard(label).className).toContain("opacity-50");
    }
  });

  it.each([
    { range: "30d", line: "Spend from sessions in the last 30 days" },
    { range: "all", line: "Spend for documents from all sessions" },
  ])(
    "states the $range cost-event window in each cost card's info text",
    async ({ range, line }) => {
      api.post.mockResolvedValue(DOCUMENT_COSTS_FIXTURES.complete);
      mountDocumentCostCards({}, range);
      for (const label of LABELS) {
        const trigger = screen.getByRole("button", { name: `About ${label}` });
        fireEvent.click(trigger);
        const dialog = await screen.findByRole("dialog", {
          name: `About ${label}`,
        });
        expect(within(dialog).getByText(new RegExp(` ${line}$`))).toBeTruthy();
        fireEvent.click(trigger);
      }
    }
  );

  it("explains the per-artifact average in its info text (ISS-15222)", async () => {
    const metric = DOCUMENTS_PROTOTYPE_METRICS.find(
      (candidate) => candidate.key === ARTIFACT_COST_PER_ARTIFACT_KEY
    );
    if (!metric?.info.how) {
      throw new Error("no per-artifact explanation");
    }
    api.post.mockResolvedValue(DOCUMENT_COSTS_FIXTURES.complete);
    mountDocumentCostCards();
    fireEvent.click(
      screen.getByRole("button", { name: `About ${metric.label}` })
    );
    const dialog = await screen.findByRole("dialog", {
      name: `About ${metric.label}`,
    });
    expect(within(dialog).getByText(metric.info.how)).toBeTruthy();
  });
});

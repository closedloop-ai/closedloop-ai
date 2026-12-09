import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import { describe, expect, it } from "vitest";
import {
  buildDocumentsSummaryCards,
  buildUnavailableDocumentsSummaryCards,
  DOCUMENTS_SUMMARY_CARD_IDS,
  DOCUMENTS_SUMMARY_TOTAL_DETAIL,
  DocumentsSummaryCardId,
  documentsSummaryWindowDetail,
} from "../documents-summary-cards";

const SUMMARY: DocumentListSummary = {
  total: 1234,
  producedByAgentSessions: 817,
  updatedInWindow: 46,
  neverEdited: 213,
  windowDays: 7,
};

function cardById(
  cards: readonly { id: string; value: number | null; detail: string }[],
  id: string
) {
  const card = cards.find((entry) => entry.id === id);
  if (card === undefined) {
    throw new Error(`no card for ${id}`);
  }
  return card;
}

describe("buildDocumentsSummaryCards", () => {
  it("puts each count on its own card", () => {
    const cards = buildDocumentsSummaryCards(SUMMARY);

    expect(cardById(cards, DocumentsSummaryCardId.Total).value).toBe(1234);
    expect(
      cardById(cards, DocumentsSummaryCardId.ProducedBySessions).value
    ).toBe(817);
    expect(cardById(cards, DocumentsSummaryCardId.UpdatedInWindow).value).toBe(
      46
    );
    expect(cardById(cards, DocumentsSummaryCardId.NeverEdited).value).toBe(213);
  });

  it("paints every registered card, in strip order", () => {
    const cards = buildDocumentsSummaryCards(SUMMARY);

    expect(cards.map((card) => card.id)).toEqual([
      ...DOCUMENTS_SUMMARY_CARD_IDS,
    ]);
  });

  it("states the shared denominator under every sub-count", () => {
    const cards = buildDocumentsSummaryCards(SUMMARY);

    expect(
      cardById(cards, DocumentsSummaryCardId.ProducedBySessions).detail
    ).toBe("Of 1,234 in this view");
    expect(cardById(cards, DocumentsSummaryCardId.NeverEdited).detail).toBe(
      "Of 1,234 in this view"
    );
    expect(cardById(cards, DocumentsSummaryCardId.Total).detail).toBe(
      DOCUMENTS_SUMMARY_TOTAL_DETAIL
    );
  });

  it("names the window the SERVER measured, not a client-side constant", () => {
    const cards = buildDocumentsSummaryCards({ ...SUMMARY, windowDays: 30 });

    expect(cardById(cards, DocumentsSummaryCardId.UpdatedInWindow).detail).toBe(
      "In the last 30 days"
    );
  });

  it("renders a measured zero as a real zero, never as an absent value", () => {
    const cards = buildDocumentsSummaryCards({
      total: 0,
      producedByAgentSessions: 0,
      updatedInWindow: 0,
      neverEdited: 0,
      windowDays: 7,
    });

    for (const card of cards) {
      expect(card.value).toBe(0);
    }
    expect(cardById(cards, DocumentsSummaryCardId.NeverEdited).detail).toBe(
      "Of 0 in this view"
    );
  });
});

describe("buildUnavailableDocumentsSummaryCards", () => {
  it("keeps every card and withdraws only the numbers", () => {
    const cards = buildUnavailableDocumentsSummaryCards("nope");

    expect(cards.map((card) => card.id)).toEqual([
      ...DOCUMENTS_SUMMARY_CARD_IDS,
    ]);
    for (const card of cards) {
      expect(card.value).toBeNull();
      expect(card.label).not.toBe("");
      expect(card.info.how).not.toBe("");
    }
  });
});

describe("documentsSummaryWindowDetail", () => {
  it("says day, singular, at a one-day window", () => {
    expect(documentsSummaryWindowDetail(1)).toBe("In the last day");
  });
});

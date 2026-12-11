import {
  partialStripCardClass,
  SUMMARY_CARD_CLASS,
  SUMMARY_CARD_STRETCH_CLASS,
  SummaryCardRow,
  summaryCardClass,
} from "@repo/app/shared/components/summary-card-row";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const FIXED_COLUMN_TIER_PATTERN = /(?:^|\s)\w+:grid-cols-\d/;
const AUTO_FIT_TRACKS_CLASS =
  "md:grid-cols-[repeat(auto-fit,minmax(var(--summary-card-min),1fr))]";

const UNMEASURED_CARD_MIN_WIDTH = "192px";

const FLEX_GROW_UTILITY_PATTERN = /(?:^|\s)grow(?:\s|$)/;

describe("SummaryCardRow (FEA-3865)", () => {
  it("keeps the single-row flex layout and publishes a min-width when wrapBelow is off", () => {
    render(
      <SummaryCardRow data-testid="row">
        <div>card</div>
      </SummaryCardRow>
    );
    const row = screen.getByText("card").parentElement as HTMLElement;
    expect(row.className).toContain("flex");
    expect(row.className).not.toContain("grid-cols-2");
    expect(row.style.getPropertyValue("--summary-card-min")).toBe(
      UNMEASURED_CARD_MIN_WIDTH
    );
  });

  it("switches from a two-column grid below md to an auto-fit min-width grid at md+ when wrapBelow is on", () => {
    render(
      <SummaryCardRow wrapBelow>
        <div>card</div>
      </SummaryCardRow>
    );
    const row = screen.getByText("card").parentElement as HTMLElement;
    expect(row.className).toContain("grid-cols-2");
    expect(row.className).toContain(AUTO_FIT_TRACKS_CLASS);
    expect(row.className).not.toContain("md:flex");
    expect(row.className).not.toContain("xs:flex");
  });

  it("spans an odd last card across both columns below md so it never orphans half-width", () => {
    render(
      <SummaryCardRow wrapBelow>
        <div>card</div>
      </SummaryCardRow>
    );
    const row = screen.getByText("card").parentElement as HTMLElement;
    expect(row.className).toContain(
      "max-md:[&>*:last-child:nth-child(odd)]:col-span-2"
    );
  });

  it("publishes a custom min-width for the card class to consume", () => {
    render(
      <SummaryCardRow minWidth={200}>
        <div>card</div>
      </SummaryCardRow>
    );
    const row = screen.getByText("card").parentElement as HTMLElement;
    expect(row.style.getPropertyValue("--summary-card-min")).toBe("200px");
  });

  it("gives the card class a full-width variant when wrapBelow is requested", () => {
    expect(summaryCardClass(false)).toBe(SUMMARY_CARD_CLASS);
    expect(summaryCardClass(false)).not.toContain("w-full");
    expect(summaryCardClass(true)).toBe("w-full");
  });
});

describe("the wrapBelow grid host (ISS-4787 follow-up)", () => {
  it("derives its md+ columns from the published per-card minimum, never a fixed count", () => {
    render(
      <SummaryCardRow wrapBelow>
        <div>card</div>
      </SummaryCardRow>
    );
    const row = screen.getByText("card").parentElement as HTMLElement;
    expect(row.classList.contains(AUTO_FIT_TRACKS_CLASS)).toBe(true);
    expect(row.style.getPropertyValue("--summary-card-min")).toBe(
      UNMEASURED_CARD_MIN_WIDTH
    );
    expect(row.className).not.toMatch(FIXED_COLUMN_TIER_PATTERN);
  });

  it("gives every grid host ONE narrow layout and ONE gutter", () => {
    render(
      <SummaryCardRow wrapBelow>
        <div>card</div>
      </SummaryCardRow>
    );
    const row = screen.getByText("card").parentElement as HTMLElement;
    expect(row.classList.contains("grid-cols-2")).toBe(true);
    expect(row.classList.contains("grid-cols-1")).toBe(false);
    expect(row.classList.contains("gap-4")).toBe(true);
    expect(row.classList.contains("gap-3")).toBe(false);
    expect(
      row.classList.contains(
        "max-md:[&>*:last-child:nth-child(odd)]:col-span-2"
      )
    ).toBe(true);
    expect(row.classList.contains("flex")).toBe(false);
  });
});

describe("a stretching band's partial strip (#7544)", () => {
  it("stretches while every card is present", () => {
    expect(
      partialStripCardClass({
        anyCardHidden: false,
        cardClassName: SUMMARY_CARD_STRETCH_CLASS,
        wrapBelow: false,
      })
    ).toBe(SUMMARY_CARD_STRETCH_CLASS);
  });

  it("falls back to the non-stretching floor once a card is hidden", () => {
    const resolved = partialStripCardClass({
      anyCardHidden: true,
      cardClassName: SUMMARY_CARD_STRETCH_CLASS,
      wrapBelow: false,
    });
    expect(resolved).toBe(SUMMARY_CARD_CLASS);
    expect(resolved).not.toMatch(FLEX_GROW_UTILITY_PATTERN);
    expect(resolved).not.toContain("basis-[");
  });
});

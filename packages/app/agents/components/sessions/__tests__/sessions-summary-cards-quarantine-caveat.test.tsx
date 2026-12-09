import {
  MATCHING_TOTAL_CAPTION,
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionsSummaryCards } from "../sessions-summary-cards";
import { cloudDeliveryFixture } from "./sessions-summary-cards.test-helpers";

function exactTotal(total: number): MatchingTotal {
  return { phase: MatchingTotalPhase.Exact, total };
}

describe("SessionsSummaryCards (ISS-4444 — honest 'couldn't be read' caveat on the Sessions card)", () => {
  it("renders no caveat when nothing was quarantined", () => {
    render(
      <SessionsSummaryCards isLoading={false} usage={cloudDeliveryFixture()} />
    );
    expect(screen.queryByText(COULD_NOT_IMPORT_ONE_PATTERN)).toBeNull();
    expect(screen.queryByText(COULD_NOT_IMPORT_MANY_PATTERN)).toBeNull();
  });

  it("surfaces the caveat in-place on the Sessions card detail when files were quarantined", () => {
    render(
      <SessionsSummaryCards
        couldNotImportLabel="3 transcripts couldn't be read"
        isLoading={false}
        matchingTotal={exactTotal(12)}
        usage={cloudDeliveryFixture()}
      />
    );
    expect(screen.getByText(COULD_NOT_IMPORT_MANY_PATTERN)).toBeInTheDocument();
    expect(screen.getByText("PRs Shipped")).toBeInTheDocument();
    expect(screen.queryByText(MATCHING_TOTAL_CAPTION)).toBeNull();
  });

  it("renders the caller's phrase verbatim rather than assembling its own", () => {
    render(
      <SessionsSummaryCards
        couldNotImportLabel="1 transcript couldn't be read"
        isLoading={false}
        matchingTotal={exactTotal(12)}
        usage={cloudDeliveryFixture()}
      />
    );
    expect(screen.getByText(COULD_NOT_IMPORT_ONE_PATTERN)).toBeInTheDocument();
  });

  it("resolves the 'Importing your history' state — the caveat shows once the import completes, cards no longer skeleton", () => {
    render(
      <SessionsSummaryCards
        alwaysAvailableLoading={false}
        couldNotImportLabel="2 transcripts couldn't be read"
        importInProgress={false}
        isLoading={false}
        matchingTotal={exactTotal(12)}
        usage={cloudDeliveryFixture()}
      />
    );
    expect(screen.queryByText(IMPORTING_HISTORY_PATTERN)).toBeNull();
    expect(screen.getByText(COULD_NOT_IMPORT_MANY_PATTERN)).toBeInTheDocument();
  });
});

const COULD_NOT_IMPORT_ONE_PATTERN = /1 transcript couldn't be read/;
const COULD_NOT_IMPORT_MANY_PATTERN = /\d+ transcripts couldn't be read/;
const IMPORTING_HISTORY_PATTERN = /Importing your history/;

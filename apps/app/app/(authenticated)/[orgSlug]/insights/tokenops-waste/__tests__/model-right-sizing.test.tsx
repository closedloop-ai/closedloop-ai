import {
  MODEL_VERDICT_LABELS,
  type ModelRightSizingRow,
  ModelVerdict,
} from "@repo/api/src/types/session-analytics";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ModelRightSizing } from "../components/model-right-sizing";
import { WidgetState } from "../components/widget-state";

const NO_VALUE_DASH = "—";

const NEEDS_12_TO_GRADE = /needs 12 sessions to grade/i;
const FEWER_THAN_12 = /fewer than 12 sessions/i;
const TOO_FEW_UNQUANTIFIED = /too few sessions to grade/i;
const ANY_NEEDS_12 = /needs 12 sessions/i;
const UNGRADED_DASH = new RegExp(`${NO_VALUE_DASH} needs 12 sessions`);
const REAL_ZERO_CONFIDENCE = /0% of cost ended in error/i;
const MODELS_UNAVAILABLE = /no model can be graded/i;
const MODELS_EMPTY = /no model cost in this range/i;
const JOB_SIZE_HEADER = /median job size \(tokens\)/i;
const FIRST_PASS_BASIS = /job size counts first-pass tokens only/i;
const BILLED_BASIS = /divides cost by every billed token/i;
const NOT_A_RATE = /do not divide into a rate/i;
const OLD_API_ROW = /old-api/;
const NEW_API_ROW = /new-api/;

const JOB_SIZE_CELL_INDEX = 4;
const BILLED_MEDIAN = 2_000_000;
const WORK_MEDIAN = 48_000;
const WORK_MEDIAN_RENDERED = "48k";

const TONE_CLASS_BY_VARIANT: Record<string, string> = {
  error: "text-destructive",
  muted: "text-muted-foreground",
  success: "text-success-foreground",
  warning: "text-warning-foreground",
};

function modelRow(
  overrides: Partial<ModelRightSizingRow> = {}
): ModelRightSizingRow {
  return {
    confidencePct: 20,
    errorOutcomeUsd: 5,
    medianTokens: 240_000,
    medianWorkTokens: 120_000,
    model: "claude-sonnet-4.6",
    sessions: 40,
    usd: 100,
    usdPerSession: 2.5,
    verdict: ModelVerdict.RightSized,
    ...overrides,
  };
}

function rowWithoutWorkMedian(
  overrides: Partial<ModelRightSizingRow> = {}
): ModelRightSizingRow {
  const { medianWorkTokens: _absent, ...rest } = modelRow(overrides);
  return rest;
}

const ALL_VERDICTS: ModelRightSizingRow[] = [
  modelRow({ model: "over", verdict: ModelVerdict.Overpowered }),
  modelRow({ model: "right", verdict: ModelVerdict.RightSized }),
  modelRow({ model: "under", verdict: ModelVerdict.Underpowered }),
  modelRow({
    confidencePct: undefined,
    model: "ungraded",
    sessions: 3,
    verdict: ModelVerdict.Ungraded,
  }),
];

describe("the model right-sizing table", () => {
  it("renders all four verdicts on their own distinct tone", () => {
    render(
      <ModelRightSizing
        minGradedSessions={12}
        models={ALL_VERDICTS}
        state={WidgetState.Ready}
      />
    );

    const seenTones = new Set<string>();
    for (const verdict of Object.values(ModelVerdict)) {
      const label = screen.getByText(MODEL_VERDICT_LABELS[verdict]);
      const tone = Object.values(TONE_CLASS_BY_VARIANT).find((cls) =>
        label.className.includes(cls)
      );
      expect(tone).toBeDefined();
      seenTones.add(tone as string);
    }
    expect(seenTones.size).toBe(Object.values(ModelVerdict).length);
  });

  it("names the token basis of each half of the verdict, and that they differ", () => {
    render(
      <ModelRightSizing
        minGradedSessions={12}
        models={ALL_VERDICTS}
        state={WidgetState.Ready}
      />
    );

    expect(screen.getByText(JOB_SIZE_HEADER)).toBeInTheDocument();
    expect(screen.getByText(FIRST_PASS_BASIS)).toBeInTheDocument();
    expect(screen.getByText(BILLED_BASIS)).toBeInTheDocument();
    expect(screen.getByText(NOT_A_RATE)).toBeInTheDocument();
  });

  it("dashes the job-size cell when the work median is absent, never the billed one", () => {
    render(
      <ModelRightSizing
        minGradedSessions={12}
        models={[
          rowWithoutWorkMedian({
            medianTokens: BILLED_MEDIAN,
            model: "old-api",
          }),
          modelRow({
            medianTokens: BILLED_MEDIAN,
            medianWorkTokens: WORK_MEDIAN,
            model: "new-api",
          }),
        ]}
        state={WidgetState.Ready}
      />
    );

    const jobSizeCell = (row: RegExp) =>
      within(screen.getByRole("row", { name: row })).getAllByRole("cell")[
        JOB_SIZE_CELL_INDEX
      ];

    expect(jobSizeCell(OLD_API_ROW).textContent).toBe(NO_VALUE_DASH);
    expect(jobSizeCell(NEW_API_ROW).textContent).toBe(WORK_MEDIAN_RENDERED);
  });

  it("names the grading threshold it is waiting on instead of saying 'too few'", () => {
    render(
      <ModelRightSizing
        minGradedSessions={12}
        models={ALL_VERDICTS}
        state={WidgetState.Ready}
      />
    );

    expect(screen.getByText(NEEDS_12_TO_GRADE)).toBeInTheDocument();
    expect(screen.getByText(FEWER_THAN_12)).toBeInTheDocument();
  });

  it("falls back to unquantified copy when the server did not send a threshold", () => {
    render(
      <ModelRightSizing
        minGradedSessions={undefined}
        models={ALL_VERDICTS}
        state={WidgetState.Ready}
      />
    );

    expect(screen.getByText(TOO_FEW_UNQUANTIFIED)).toBeInTheDocument();
    expect(screen.queryByText(ANY_NEEDS_12)).toBeNull();
  });

  it("keeps an ungraded dash visibly different from a real zero", () => {
    render(
      <ModelRightSizing
        minGradedSessions={12}
        models={[
          modelRow({
            confidencePct: undefined,
            model: "ungraded",
            verdict: ModelVerdict.Ungraded,
          }),
          modelRow({
            confidencePct: 0,
            errorOutcomeUsd: 0,
            model: "clean",
            verdict: ModelVerdict.RightSized,
          }),
        ]}
        state={WidgetState.Ready}
      />
    );

    expect(screen.getByText(UNGRADED_DASH)).toBeInTheDocument();
    expect(screen.getByText(REAL_ZERO_CONFIDENCE)).toBeInTheDocument();
  });

  it("keeps loading, unavailable and empty as three different answers", () => {
    const { rerender } = render(
      <ModelRightSizing
        minGradedSessions={12}
        models={undefined}
        state={WidgetState.Loading}
      />
    );
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.queryByText(MODELS_UNAVAILABLE)).toBeNull();

    rerender(
      <ModelRightSizing
        minGradedSessions={12}
        models={undefined}
        state={WidgetState.Unavailable}
      />
    );
    expect(screen.getByText(MODELS_UNAVAILABLE)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();

    rerender(
      <ModelRightSizing
        minGradedSessions={12}
        models={[]}
        state={WidgetState.Ready}
      />
    );
    const table = screen.getByRole("table");
    expect(within(table).getByText(MODELS_EMPTY)).toBeInTheDocument();
    expect(screen.queryByText(MODELS_UNAVAILABLE)).toBeNull();
  });
});

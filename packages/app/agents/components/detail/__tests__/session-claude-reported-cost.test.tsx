import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  renderCanonicalSessionDetails,
  sessionDetailsValue,
} from "./session-details-test-helpers";

const CLAUDE_REPORTED_LABEL = "Claude reported";
const ESTIMATE_USD = 1438.84;
const REPORTED_USD = 1502.1;
const ESTIMATE_TEXT = "$1,438.84";
const REPORTED_TEXT = "$1,502.10";

function costRowWithPair(reportedText: string): string {
  return `${ESTIMATE_TEXT}ClosedLoop estimate${reportedText}Claude reported`;
}

describe("ISS-7229 session-detail Claude-reported cost", () => {
  it("renders the reported figure beside the estimate", () => {
    renderPanel({ authoritativeCostUsd: REPORTED_USD });

    expect(readRow("Estimated cost")).toBe(costRowWithPair(REPORTED_TEXT));
    expect(countText(ESTIMATE_TEXT)).toBe(1);
  });

  it("renders no reported row, and never the estimate, when Claude reported nothing", () => {
    renderPanel({ authoritativeCostUsd: null });

    expect(screen.queryByText(CLAUDE_REPORTED_LABEL)).toBeNull();
    expect(countText(ESTIMATE_TEXT)).toBe(1);
    expect(readRow("Estimated cost")).toBe(ESTIMATE_TEXT);
  });

  it("treats an omitted field the same as an explicit null", () => {
    renderPanel({ authoritativeCostUsd: undefined });

    expect(screen.queryByText(CLAUDE_REPORTED_LABEL)).toBeNull();
    expect(countText(ESTIMATE_TEXT)).toBe(1);
  });

  it("renders a reported zero rather than treating it as absent", () => {
    renderPanel({ authoritativeCostUsd: 0 });

    expect(readRow("Estimated cost")).toBe(costRowWithPair("$0.00"));
  });

  it("never captions an unavailable estimate, and keeps Claude's figure", () => {
    renderPanel({
      authoritativeCostUsd: REPORTED_USD,
      estimatedCost: 0,
    });

    expect(screen.queryByText("ClosedLoop estimate")).toBeNull();
    expect(readRow("Estimated cost")).toBe(`—${REPORTED_TEXT}Claude reported`);
  });
});

function readRow(label: string): string {
  return (sessionDetailsValue(label).textContent ?? "").trim();
}
function countText(text: string): number {
  return screen.queryAllByText(text).length;
}

function renderPanel({
  authoritativeCostUsd,
  estimatedCost = ESTIMATE_USD,
}: {
  authoritativeCostUsd: number | null | undefined;
  estimatedCost?: number;
}) {
  const base = createAgentSessionDetailFixture();
  const session: AgentSessionDetail = {
    ...base,
    estimatedCost,
    turns: base.turns ?? 1,
    inputTokens: base.inputTokens > 0 ? base.inputTokens : 1000,
    outputTokens: base.outputTokens > 0 ? base.outputTokens : 1000,
    billingMode: null,
    authoritativeCostUsd,
  };
  renderCanonicalSessionDetails(session);
}

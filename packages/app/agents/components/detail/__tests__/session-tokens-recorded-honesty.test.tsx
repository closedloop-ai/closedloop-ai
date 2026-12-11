import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { GRID_EMPTY_VALUE_GLYPH } from "@repo/design-system/components/ui/grid-table-card";
import { renderHook, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { hasRecordedTokenUsage } from "../../../lib/cost-availability";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { useSessionMetricEvidence } from "../session-metric-evidence";
import {
  renderCanonicalSessionDetails,
  sessionDetailsValue,
} from "./session-details-test-helpers";

const TOKEN_LABELS = [
  "Input tokens",
  "Output tokens",
  "Cache read tokens",
  "Cache write tokens",
];

describe("ISS-5637 canonical Details distinguishes missing usage from measured zeros", () => {
  // ISS-13169: an unrecorded session draws each token row as the dash and the
  // not-recorded sentence, where #9939 omitted the rows.
  it("does not state four measured zeros for the zero-usage record both producers emit", () => {
    const record = producerRecord(NO_RECORDED_USAGE);
    renderCanonicalSessionDetails(record);
    const sentence = tokenSentence(record);
    for (const label of TOKEN_LABELS) {
      expect(unrecordedState(label, sentence)).toEqual(UNRECORDED);
    }
    expect(document.body.textContent).not.toMatch(FABRICATED_ZERO_COUNTER);
    expect(screen.getByText("Session details")).toBeVisible();
  });

  it("keeps per-counter zeros when other usage was recorded", () => {
    mount(RECORDED_WITH_ZERO_CACHE);
    expect(sessionDetailsValue("Input tokens")).toHaveTextContent("1,234");
    expect(sessionDetailsValue("Output tokens")).toHaveTextContent("56");
    expect(sessionDetailsValue("Cache read tokens")).toHaveTextContent("0");
    expect(sessionDetailsValue("Cache write tokens")).toHaveTextContent("0");
    for (const label of TOKEN_LABELS) {
      expect(sessionDetailsValue(label)).not.toHaveTextContent("—");
    }
  });

  it("renders every fully recorded counter without a missing-usage explanation", () => {
    mount(FULLY_RECORDED);
    for (const [label, value] of TOKEN_LABELS.map((label, index) => [
      label,
      ["12,000", "3,200", "900", "400"][index],
    ])) {
      expect(sessionDetailsValue(label).textContent).toBe(value);
    }
  });

  it("does not fabricate counters omitted by a version-skewed producer", () => {
    const record = producerRecord(NO_RECORDED_USAGE);
    for (const key of DISPLAY_COUNTER_KEYS) {
      Reflect.deleteProperty(record, key);
    }
    renderCanonicalSessionDetails(record);
    const sentence = tokenSentence(record);
    for (const label of TOKEN_LABELS) {
      expect(unrecordedState(label, sentence)).toEqual(UNRECORDED);
    }
    expect(document.body.textContent).not.toContain("undefined");
  });

  it("preserves the other counters and cost when one counter was not recorded", () => {
    const record = producerRecord(RECORDED_WITH_ZERO_CACHE);
    record.cache = null;
    renderCanonicalSessionDetails(record);
    expect(sessionDetailsValue("Input tokens")).toHaveTextContent("1,234");
    expect(sessionDetailsValue("Output tokens")).toHaveTextContent("56");
    expect(sessionDetailsValue("Cache write tokens")).toHaveTextContent("0");
    expect(
      screen.queryByRole("group", { name: "Cache read tokens" })
    ).toBeNull();
    expect(sessionDetailsValue("Estimated cost")).toHaveTextContent("$0.42");
  });
});

describe("ISS-5637 one Session Details record, one usage story", () => {
  // ISS-13169: the Estimated cost row draws the same dash as the token rows.
  it("states neither token measurements nor priced cost when usage was not recorded", () => {
    const record = producerRecord(NO_RECORDED_USAGE);
    renderCanonicalSessionDetails(record);
    expect(sessionDetailsValue("Estimated cost").textContent).toBe(
      GRID_EMPTY_VALUE_GLYPH
    );
    const sentence = tokenSentence(record);
    for (const label of TOKEN_LABELS) {
      expect(unrecordedState(label, sentence)).toEqual(UNRECORDED);
    }
  });

  it("states both tokens and cost when usage was recorded", () => {
    mount(RECORDED_WITH_ZERO_CACHE);
    expect(sessionDetailsValue("Estimated cost")).toHaveTextContent("$0.42");
    expect(sessionDetailsValue("Input tokens")).toHaveTextContent("1,234");
  });
});

describe("ISS-5637 recorded-usage evidence", () => {
  it("is absent when every counter is zero", () => {
    expect(hasRecordedTokenUsage(NO_RECORDED_USAGE)).toBe(false);
  });
  it("is present when cache writes are the only positive counter", () => {
    expect(
      hasRecordedTokenUsage({ ...NO_RECORDED_USAGE, cacheWriteTokens: 7 })
    ).toBe(true);
  });
  it("treats omitted counters as unknown rather than crashing", () => {
    expect(hasRecordedTokenUsage({})).toBe(false);
  });
});

type TokenUsage = Pick<
  AgentSessionDetail,
  "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens"
>;
const NO_RECORDED_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};
const RECORDED_WITH_ZERO_CACHE: TokenUsage = {
  inputTokens: 1234,
  outputTokens: 56,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};
const FULLY_RECORDED: TokenUsage = {
  inputTokens: 12_000,
  outputTokens: 3200,
  cacheReadTokens: 900,
  cacheWriteTokens: 400,
};
const DISPLAY_COUNTER_KEYS = [
  "tokensIn",
  "tokensOut",
  "cache",
  "cacheWrite",
] as const satisfies readonly (keyof AgentSessionDetail)[];

function producerRecord(usage: TokenUsage): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    ...usage,
    turns: 1,
    toolCallsTotal: 0,
    toolUseCount: 0,
    billingMode: null,
    estimatedCost: usage.inputTokens > 0 ? 0.42 : 0,
    tokensIn: usage.inputTokens,
    tokensOut: usage.outputTokens,
    cache: usage.cacheReadTokens,
    cacheWrite: usage.cacheWriteTokens,
    metadata: null,
    tokenUsageByModel: [],
  });
}

function mount(usage: TokenUsage) {
  return renderCanonicalSessionDetails(producerRecord(usage));
}

const ANY_DIGIT = /\d/;
/** The four measured zeros ISS-5637 reported, in any row of the panel. */
const FABRICATED_ZERO_COUNTER = /\b0 (?:in|out|cache read|cache write)\b/;
const UNRECORDED = { dash: true, explained: true, statesNumber: false };

/** The sentence the token cells render for this record, from their own source. */
function tokenSentence(record: AgentSessionDetail): string {
  const { explanation } = renderHook(() => useSessionMetricEvidence(record))
    .result.current.tokens;
  if (!explanation) {
    throw new Error("Expected the unrecorded token rows to carry a sentence");
  }
  return explanation;
}

/** Whether a row draws the empty affordance, states its sentence, and no number. */
function unrecordedState(label: string, sentence: string) {
  const value = sessionDetailsValue(label);
  const text = value.textContent ?? "";
  return {
    dash: value.querySelector('[data-slot="grid-empty-value"]') !== null,
    explained: text.includes(sentence),
    statesNumber: ANY_DIGIT.test(text),
  };
}

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { TRACE_PREFIX_COUNTED_NOTE } from "@repo/app/shared/lib/trace-truncation-copy";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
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

describe("ISS-5565 measured facts on canonical Session Details", () => {
  // ISS-13169: an unrecorded session draws every counter as its dash and
  // sentence, where #9939 omitted the rows.
  it("does not turn unknown token counters into measured zeros", () => {
    mount({ tokensIn: null, tokensOut: null, cache: null, cacheWrite: null });
    for (const label of TOKEN_LABELS) {
      expect(unrecordedState(label, TOKENS_UNRECORDED)).toEqual(UNRECORDED);
    }
  });

  it("keeps the counters it has and omits only the unknown automatic fields", () => {
    mount({ tokensIn: 1234, tokensOut: 56, cache: null, cacheWrite: null });
    expect(sessionDetailsValue("Input tokens")).toHaveTextContent("1,234");
    expect(sessionDetailsValue("Output tokens")).toHaveTextContent("56");
    expect(
      screen.queryByRole("group", { name: "Cache read tokens" })
    ).toBeNull();
    expect(
      screen.queryByRole("group", { name: "Cache write tokens" })
    ).toBeNull();
  });

  // ISS-13169: drawn as its dash and sentence (ISS-5581), no longer omitted.
  it("does not turn an unrecorded autonomy into a zero score", () => {
    mount({ autonomy: null });
    expect(unrecordedState("Autonomy", AUTONOMY_UNRECORDED)).toEqual(
      UNRECORDED
    );
  });

  it("keeps the missing-counter explanation visible beside the known counters", () => {
    mount({ tokensIn: 100, tokensOut: 200, cache: null, cacheWrite: null });
    for (const label of ["Input tokens", "Output tokens"]) {
      expect(
        within(sessionDetailsValue(label)).getByText(
          "Cache reads and cache writes were not recorded for this session"
        )
      ).toBeVisible();
    }
  });

  it("does not qualify fully recorded counters as missing", () => {
    mount({ tokensIn: 3, tokensOut: 4, cache: 1, cacheWrite: 2 });
    for (const label of TOKEN_LABELS) {
      expect(sessionDetailsValue(label).querySelector(".text-xs")).toBeNull();
    }
  });

  it("keeps a measured turn count without inventing a steer count", () => {
    mount({ turns: 7, steeringEpisodes: null });
    expect(sessionDetailsValue("Turns").textContent).toBe("7");
    expect(unrecordedState("Steers", STEERS_UNRECORDED)).toEqual(UNRECORDED);
  });

  it("keeps a recorded zero-steer run", () => {
    mount({ turns: 7, steeringEpisodes: 0 });
    expect(sessionDetailsValue("Steers").textContent).toBe("0");
  });

  it("falls back to the transcript length before treating turns as unknown", () => {
    const session = createAgentSessionDetailFixture({
      turns: null,
      steeringEpisodes: 3,
    });
    renderCanonicalSessionDetails(session);
    expect(session.turnItems?.length).toBeGreaterThan(0);
    expect(sessionDetailsValue("Turns").textContent).toBe(
      String(session.turnItems?.length)
    );
  });

  it("keeps known steering without inventing turns when no transcript was served", () => {
    mount({ turns: null, turnItems: undefined, steeringEpisodes: 3 });
    expect(unrecordedState("Turns", TURNS_UNRECORDED)).toEqual(UNRECORDED);
    expect(sessionDetailsValue("Steers").textContent).toBe("3");
  });

  it("keeps the recorded no-tool-calls state when the other work counts are unknown", () => {
    mount({
      turns: null,
      turnItems: undefined,
      steeringEpisodes: null,
      toolCallsTotal: null,
      toolUseCount: 0,
    });
    expect(unrecordedState("Turns", TURNS_UNRECORDED)).toEqual(UNRECORDED);
    expect(unrecordedState("Steers", STEERS_UNRECORDED)).toEqual(UNRECORDED);
    expect(sessionDetailsValue("Number of tool calls")).toHaveTextContent(
      "No tool calls"
    );
  });

  it("keeps measured tool calls when both neighboring work counts are unknown", () => {
    mount({
      turns: null,
      turnItems: undefined,
      steeringEpisodes: null,
      toolCallsTotal: null,
      toolUseCount: 12,
    });
    expect(sessionDetailsValue("Number of tool calls")).toHaveTextContent("12");
    expect(unrecordedState("Turns", TURNS_UNRECORDED)).toEqual(UNRECORDED);
    expect(unrecordedState("Steers", STEERS_UNRECORDED)).toEqual(UNRECORDED);
  });

  it("keeps a prefix-counted steer figure with its own visible qualifier", () => {
    mount({ turns: 7, steeringEpisodes: 4, steeringEpisodesTruncated: true });
    expect(sessionDetailsValue("Steers")).toHaveTextContent("4");
    expect(
      within(sessionDetailsValue("Steers")).getByText(
        `Steering episodes were ${TRACE_PREFIX_COUNTED_NOTE}`
      )
    ).toBeVisible();
  });

  it("does not describe whole-run tool calls or recorded turns as a prefix", () => {
    mount({
      turns: 7,
      toolCallsTotal: 310,
      eventsTruncated: true,
      steeringEpisodes: 4,
      steeringEpisodesTruncated: true,
    });
    expect(sessionDetailsValue("Number of tool calls")).toHaveTextContent(
      "310"
    );
    expect(sessionDetailsValue("Number of tool calls")).not.toHaveTextContent(
      TRACE_PREFIX_COUNTED_NOTE
    );
    expect(sessionDetailsValue("Turns")).not.toHaveTextContent(
      TRACE_PREFIX_COUNTED_NOTE
    );
    expect(sessionDetailsValue("Steers")).toHaveTextContent(
      TRACE_PREFIX_COUNTED_NOTE
    );
  });

  it("qualifies both event-derived counts without merging their populations", () => {
    mount({
      turns: null,
      eventsTruncated: true,
      steeringEpisodes: 4,
      steeringEpisodesTruncated: true,
    });
    expect(sessionDetailsValue("Turns")).toHaveTextContent(
      `Turns were ${TRACE_PREFIX_COUNTED_NOTE}`
    );
    expect(sessionDetailsValue("Steers")).toHaveTextContent(
      `Steering episodes were ${TRACE_PREFIX_COUNTED_NOTE}`
    );
  });

  it("does not qualify a whole-run steer count when only the raw event read was cut", () => {
    mount({ turns: 7, eventsTruncated: true, steeringEpisodes: 4 });
    expect(sessionDetailsValue("Steers").textContent).toBe("4");
    expect(sessionDetailsValue("Turns").textContent).toBe("7");
  });

  it("retains a prefix-qualified steer count when no turn count was recorded", () => {
    mount({
      turns: null,
      turnItems: undefined,
      steeringEpisodes: 4,
      steeringEpisodesTruncated: true,
    });
    expect(unrecordedState("Turns", TURNS_UNRECORDED)).toEqual(UNRECORDED);
    expect(sessionDetailsValue("Steers")).toHaveTextContent(
      `Steering episodes were ${TRACE_PREFIX_COUNTED_NOTE}`
    );
  });

  it("makes no prefix claim when neither affected number is available", () => {
    mount({
      turns: null,
      turnItems: undefined,
      eventsTruncated: true,
      steeringEpisodes: null,
    });
    expect(unrecordedState("Turns", TURNS_UNRECORDED)).toEqual(UNRECORDED);
    expect(unrecordedState("Steers", STEERS_UNRECORDED)).toEqual(UNRECORDED);
    expect(
      screen.queryByText(TRACE_PREFIX_COUNTED_NOTE, { exact: false })
    ).toBeNull();
    expect(sessionDetailsValue("Number of tool calls")).toBeVisible();
  });

  it("leaves complete counts unqualified", () => {
    mount({ turns: 7, toolCallsTotal: 310, steeringEpisodes: 4 });
    expect(sessionDetailsValue("Turns").textContent).toBe("7");
    expect(sessionDetailsValue("Steers").textContent).toBe("4");
    expect(sessionDetailsValue("Number of tool calls")).toHaveTextContent(
      "310"
    );
  });

  it("treats an empty served transcript as measured zero turns", () => {
    mount({ turns: null, turnItems: [], steeringEpisodes: 3 });
    expect(sessionDetailsValue("Turns").textContent).toBe("0");
  });

  it.each([92, 0])("keeps the measured autonomy score %s", (autonomy) => {
    mount({ autonomy });
    expect(sessionDetailsValue("Autonomy")).toHaveTextContent(
      `${autonomy}/100`
    );
  });

  it("keeps a prefix-counted autonomy score and its visible explanation", () => {
    mount({ autonomy: 41, autonomyTruncated: true });
    expect(sessionDetailsValue("Autonomy")).toHaveTextContent("41/100");
    expect(sessionDetailsValue("Autonomy")).toHaveTextContent(
      TRACE_PREFIX_COUNTED_NOTE
    );
  });
});

function mount(overrides: Partial<AgentSessionDetail>) {
  return renderCanonicalSessionDetails(
    createAgentSessionDetailFixture(overrides)
  );
}

/** The ISS-5581 sentences each unrecorded row states beside its dash. */
const TOKENS_UNRECORDED = "Token counts were not recorded for this session";
const AUTONOMY_UNRECORDED = "Autonomy was not recorded for this session";
const TURNS_UNRECORDED = "Turns were not recorded for this session";
const STEERS_UNRECORDED =
  "Steering episodes were not recorded for this session";

const UNRECORDED = { dash: true, explained: true };

/** Whether a row draws the empty affordance and states its sentence. */
function unrecordedState(label: string, sentence: string) {
  const value = sessionDetailsValue(label);
  return {
    dash: value.querySelector('[data-slot="grid-empty-value"]') !== null,
    explained: (value.textContent ?? "").includes(sentence),
  };
}

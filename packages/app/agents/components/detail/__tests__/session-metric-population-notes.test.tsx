import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createFoldedUsageSessionFixture } from "../session-metric-population-fixture";
import {
  renderCanonicalSessionDetails,
  sessionDetailsValue,
} from "./session-details-test-helpers";

const TURNS_NOTE = "Turns counts parent turns";
const TOKENS_NOTE = "Tokens counts all round-trips, including delegated work";
const COST_NOTE = "Cost covers all round-trips, including delegated work";
const TOKEN_LABELS = [
  "Input tokens",
  "Output tokens",
  "Cache read tokens",
  "Cache write tokens",
];

describe("ISS-7737 canonical Details population disclosure", () => {
  it("keeps the parent-turn sentence beside the recorded turn count", () => {
    mount(true);
    expect(sessionDetailsValue("Turns")).toHaveTextContent("1,016");
    expect(sessionDetailsValue("Turns")).toHaveTextContent(TURNS_NOTE);
  });

  it("does not call a rendered-row fallback recorded parent turns", () => {
    mount(true, { turns: null });
    expect(sessionDetailsValue("Turns")).toHaveTextContent("7");
    expect(sessionDetailsValue("Turns")).not.toHaveTextContent(TURNS_NOTE);
  });

  it("keeps the folded population beside all four counters and cost", () => {
    mount(true);
    expect(sessionDetailsValue("Cache read tokens")).toHaveTextContent(
      "7,994,296,736"
    );
    for (const label of TOKEN_LABELS) {
      expect(sessionDetailsValue(label)).toHaveTextContent(TOKENS_NOTE);
    }
    expect(sessionDetailsValue("Estimated cost")).toHaveTextContent(
      "$6,229.94"
    );
    expect(sessionDetailsValue("Estimated cost")).toHaveTextContent(COST_NOTE);
  });

  it("states each population once per field, visibly and accessibly", () => {
    mount(true);
    for (const [label, note] of [
      ["Turns", TURNS_NOTE],
      ...TOKEN_LABELS.map((label) => [label, TOKENS_NOTE]),
      ["Estimated cost", COST_NOTE],
    ]) {
      const value = sessionDetailsValue(label);
      const sentence = within(value).getByText(note, { exact: true });
      expect(sentence).toBeVisible();
      expect(sentence).not.toHaveClass("sr-only");
      expect(value.textContent?.split(note)).toHaveLength(2);
    }
  });

  it("states no population with the flag closed", () => {
    mount(false);
    for (const note of [TURNS_NOTE, TOKENS_NOTE, COST_NOTE]) {
      expect(screen.queryByText(note)).toBeNull();
    }
    expect(sessionDetailsValue("Estimated cost")).toHaveTextContent(
      "$6,229.94"
    );
  });

  it("also describes the dollars on a subscription session", () => {
    mount(true, { billingMode: "max_20x" });
    expect(sessionDetailsValue("Estimated cost")).toHaveTextContent(
      "$6,229.94"
    );
    expect(sessionDetailsValue("Estimated cost")).toHaveTextContent(COST_NOTE);
  });

  it("removes no figure and moves no field when the flag opens", () => {
    const closed = mount(false);
    const before = labelledValues();
    closed.unmount();
    mount(true);
    expect(labelledValues()).toEqual(before);
    expect(before).toContainEqual(["turn-count", "1,016"]);
    expect(before).toContainEqual(["cache-read-tokens", "7,994,296,736"]);
    expect(before).toContainEqual(["cost", "$6,229.94"]);
  });
});

function mount(
  disclosed: boolean,
  overrides: Partial<AgentSessionDetail> = {}
) {
  return renderCanonicalSessionDetails(
    createFoldedUsageSessionFixture(overrides),
    disclosed ? [SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY] : []
  );
}

function labelledValues(): [string, string][] {
  return [...document.querySelectorAll("[data-details-field]")].map((row) => {
    const clone = row.cloneNode(true) as HTMLElement;
    for (const node of clone.querySelectorAll(".sr-only, .text-xs")) {
      node.remove();
    }
    return [
      row.getAttribute("data-details-field") ?? "",
      clone.lastElementChild?.textContent?.trim() ?? "",
    ];
  });
}

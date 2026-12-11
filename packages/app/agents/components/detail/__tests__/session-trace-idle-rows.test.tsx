import { SessionTrace } from "@repo/app/shared/components/session-trace/trace";
import {
  getTraceGroupKey,
  groupIndexForRow,
} from "@repo/app/shared/components/session-trace/trace-group-lookup";
import {
  buildTraceGroupsWithIdleRows,
  type TraceGroup,
} from "@repo/app/shared/components/session-trace/trace-groups";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createSessionTraceScenario } from "../session-trace-scenario-fixture";
import { withProviders } from "./agent-session-detail-view.test-helpers";

const IDLE_ROW_TEXT = "Idle gap · 3m";
const TRAILING_IDLE_ROW_TEXT = "Idle gap · 1h";
const TRAILING_IDLE_GAP_MS = 3_600_000;
const FAIL_ROW = 2;

describe("session trace idle rows (ISS-8652)", () => {
  it("renders the idle span as its own row, with its duration in that row", () => {
    const { container } = render(
      withProviders(
        <SessionTrace items={createSessionTraceScenario().traceItems} />,
        []
      )
    );

    expect(screen.getByText(IDLE_ROW_TEXT)).toBeInTheDocument();
    const rows = renderedRowText(container);
    expect(rowIndexOf(rows, "Rate limit reached")).toBeGreaterThanOrEqual(0);
    expect(rowIndexOf(rows, "Rate limit reached")).toBeLessThan(
      rowIndexOf(rows, IDLE_ROW_TEXT)
    );
    expect(rowIndexOf(rows, IDLE_ROW_TEXT)).toBeLessThan(
      rowIndexOf(rows, "Ran 3 tools")
    );
  });

  it("renders no idle row for a trace that has no idle span", () => {
    render(
      withProviders(
        <SessionTrace
          items={createSessionTraceScenario({ withIdleSpan: false }).traceItems}
        />,
        []
      )
    );

    expect(screen.getByText("Rate limit reached")).toBeInTheDocument();
    expect(screen.getByText("Ran 3 tools")).toBeInTheDocument();
    expect(screen.queryByText(IDLE_ROW_TEXT)).toBeNull();
  });

  it("gives each idle span its own group, key, and gap, in trace order", () => {
    const groups = buildTraceGroupsWithIdleRows(
      createSessionTraceScenario({
        trailingIdleGapMs: TRAILING_IDLE_GAP_MS,
      }).traceItems
    );

    expect(groups.map((group) => group.kind)).toStrictEqual([
      "msg",
      "event",
      "idle",
      "msg",
      "idle",
      "end",
    ]);
    const idleGroups = groups.filter(isIdleGroup);
    expect(idleGroups.map(getTraceGroupKey)).toStrictEqual([
      "idle-0",
      "idle-1",
    ]);
    expect(idleGroups.map((group) => group.gapMs)).toStrictEqual([
      180_000,
      TRAILING_IDLE_GAP_MS,
    ]);
  });

  it("skips idle groups as scrub targets while they still occupy an index", () => {
    const groups = buildTraceGroupsWithIdleRows(
      createSessionTraceScenario({
        trailingIdleGapMs: TRAILING_IDLE_GAP_MS,
      }).traceItems
    );

    expect(groupIndexForRow(groups, FAIL_ROW)).toBe(3);
  });

  it("renders both idle rows when a trace has two gaps", () => {
    render(
      withProviders(
        <SessionTrace
          items={
            createSessionTraceScenario({
              trailingIdleGapMs: TRAILING_IDLE_GAP_MS,
            }).traceItems
          }
        />,
        []
      )
    );

    expect(screen.getByText(IDLE_ROW_TEXT)).toBeInTheDocument();
    expect(screen.getByText(TRAILING_IDLE_ROW_TEXT)).toBeInTheDocument();
  });
});

function renderedRowText(container: HTMLElement): string[] {
  const root = container.querySelector(".st");
  if (!root) {
    return [];
  }
  return Array.from(root.children).map((row) => row.textContent ?? "");
}

function rowIndexOf(rows: readonly string[], needle: string): number {
  return rows.findIndex((row) => row.includes(needle));
}

function isIdleGroup(
  group: TraceGroup
): group is Extract<TraceGroup, { kind: "idle" }> {
  return group.kind === "idle";
}

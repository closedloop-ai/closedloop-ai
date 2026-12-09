import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const markdownRenderCounts = new Map<string, number>();
vi.mock("../trace-markdown", () => ({
  TraceMarkdown: ({ text }: { text: string }) => {
    markdownRenderCounts.set(text, (markdownRenderCounts.get(text) ?? 0) + 1);
    return <div data-testid="trace-md">{text}</div>;
  },
}));

import { SessionTrace } from "../trace";
import type { SessionTraceItem } from "../trace-groups";

afterEach(() => {
  cleanup();
  markdownRenderCounts.clear();
});

const agentActor = {
  name: "claude-opus-4-8",
  sessionId: "s1",
  human: null,
  color: "var(--primary)",
};

const humanActor = {
  name: "LD",
  sessionId: "s1",
  human: "LD",
  color: "#000",
};

function sayItem(row: number, text: string): SessionTraceItem {
  return {
    type: "say",
    _row: row,
    t: "00:00",
    tMs: row,
    cum: 0,
    actor: agentActor,
    text,
  };
}

function promptItem(row: number, text: string): SessionTraceItem {
  return {
    type: "prompt",
    _row: row,
    t: "00:00",
    tMs: row,
    cum: 0,
    actor: humanActor,
    text,
  };
}

function alternatingRow(row: number): SessionTraceItem {
  return row % 2 === 0
    ? promptItem(row, `row-body-${row}`)
    : sayItem(row, `row-body-${row}`);
}

describe("SessionTrace render count on activeRow change", () => {
  it("re-renders only the rows whose active state flips, not every row", () => {
    const items: SessionTraceItem[] = Array.from({ length: 20 }, (_, index) =>
      alternatingRow(index)
    );

    const { rerender } = render(
      <SessionTrace activeRow={null} items={items} />
    );

    for (let index = 0; index < items.length; index += 1) {
      expect(markdownRenderCounts.get(`row-body-${index}`)).toBe(1);
    }

    rerender(<SessionTrace activeRow={5} items={items} />);
    rerender(<SessionTrace activeRow={6} items={items} />);

    const expectedRenders = new Map<number, number>([
      [5, 3],
      [6, 2],
    ]);
    for (let index = 0; index < items.length; index += 1) {
      const count = markdownRenderCounts.get(`row-body-${index}`);
      expect(count).toBe(expectedRenders.get(index) ?? 1);
    }
  });
});

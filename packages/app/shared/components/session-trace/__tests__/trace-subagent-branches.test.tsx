import {
  type AgentComponentInvocationAnchor,
  AgentComponentInvocationAnchorKind,
} from "@repo/api/src/types/agent-component-invocation";
import type { TurnItem } from "@repo/api/src/types/agent-session";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionTraceSubagent } from "../trace-subagent";

type SubagentItem = Extract<TurnItem, { type: "subagent" }>;

function makeItem(overrides: Partial<SubagentItem> = {}): SubagentItem {
  return {
    type: "subagent",
    _row: 1,
    t: "t",
    tMs: 0,
    cum: 0,
    actor: { name: "Claude", sessionId: "s1", human: null, color: "blue" },
    sub: "Review lane",
    subagentType: null,
    status: "done",
    model: null,
    duration: null,
    tokens: null,
    cost: null,
    body: [],
    ...overrides,
  };
}

function summaryText(container: HTMLElement): string | null | undefined {
  return container.querySelector(".st-sub-sum")?.textContent;
}

describe("SessionTraceSubagent label", () => {
  it("shows the invocation name alone when there is no type", () => {
    const { container } = render(<SessionTraceSubagent item={makeItem()} />);
    expect(summaryText(container)).toBe("Review lane");
  });

  it("appends the type when it differs from the name", () => {
    const { container } = render(
      <SessionTraceSubagent item={makeItem({ subagentType: "review" })} />
    );
    expect(summaryText(container)).toBe("Review lane (review)");
  });

  it("omits the type when it equals the name", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({ sub: "reviewer", subagentType: "reviewer" })}
      />
    );
    expect(summaryText(container)).toBe("reviewer");
  });

  it("falls back to the generic label when the name is empty", () => {
    const { container } = render(
      <SessionTraceSubagent item={makeItem({ sub: "" })} />
    );
    expect(summaryText(container)).toBe("Sub-agent");
  });

  it("combines the fallback label with the type", () => {
    const { container } = render(
      <SessionTraceSubagent item={makeItem({ sub: "", subagentType: "x" })} />
    );
    expect(summaryText(container)).toBe("Sub-agent (x)");
  });

  it("keeps an sr-only kind prefix before the label", () => {
    const { container } = render(<SessionTraceSubagent item={makeItem()} />);
    expect(container.querySelector(".sr-only")?.textContent).toBe("Sub-agent ");
  });
});

describe("SessionTraceSubagent meta row", () => {
  it("renders no meta row when duration, tokens and cost are all absent", () => {
    const { container } = render(<SessionTraceSubagent item={makeItem()} />);
    expect(container.querySelector(".st-sub-meta")).toBeNull();
  });

  it("renders duration, tokens and cost in order with separators", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({ duration: "2m", tokens: "10k", cost: "$0.20" })}
      />
    );
    const parts = [...container.querySelectorAll(".st-sub-meta-part")].map(
      (node) => node.textContent
    );
    expect(parts).toEqual(["2m", "10k", "$0.20"]);
    const seps = [...container.querySelectorAll(".st-sub-meta-sep")].map(
      (node) => node.textContent
    );
    expect(seps).toEqual([" · ", " · "]);
  });

  it("renders no separator for a single part", () => {
    const { container } = render(
      <SessionTraceSubagent item={makeItem({ duration: "2m" })} />
    );
    expect(container.querySelector(".st-sub-meta-sep")).toBeNull();
    expect(container.querySelectorAll(".st-sub-meta-part")).toHaveLength(1);
  });

  it("classes and titles only the cost part", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({ duration: "2m", cost: "$0.20" })}
      />
    );
    const [duration, cost] = [
      ...container.querySelectorAll(".st-sub-meta-part"),
    ];
    expect(duration?.className).not.toContain("cost");
    expect(duration?.hasAttribute("title")).toBe(false);
    expect(cost?.className).toContain("cost");
    expect(cost?.getAttribute("title")).toBe(
      "Cost attributed to this sub-agent"
    );
  });

  it("drops an empty-string token part but keeps the others", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({ duration: "2m", tokens: "", cost: "$1" })}
      />
    );
    const parts = [...container.querySelectorAll(".st-sub-meta-part")].map(
      (node) => node.textContent
    );
    expect(parts).toEqual(["2m", "$1"]);
  });
});

describe("SessionTraceSubagent event count", () => {
  it("renders no count when the body is empty", () => {
    const { container } = render(<SessionTraceSubagent item={makeItem()} />);
    expect(container.querySelector(".st-sub-count")).toBeNull();
  });

  it("counts singular event", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({
          body: [{ kind: "tool", text: "Bash", t: "10:00" }],
        })}
      />
    );
    expect(container.querySelector(".st-sub-count")?.textContent).toBe(
      "(1 event)"
    );
  });

  it("counts only timestamped tool and event lines", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({
          body: [
            { kind: "task", text: "do it", t: "10:00" },
            { kind: "tool", text: "synthetic current tool" },
            { kind: "tool", text: "Bash", t: "10:01" },
            { kind: "event", text: "ev", t: "10:02" },
            { kind: "event", text: "ev no time" },
            { kind: "status", text: "done", t: "10:03" },
          ],
        })}
      />
    );
    expect(container.querySelector(".st-sub-count")?.textContent).toBe(
      "(2 events)"
    );
  });

  it("renders no count when the body has only task and status lines", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({
          body: [
            { kind: "task", text: "do it", t: "10:00" },
            { kind: "status", text: "done", t: "10:03" },
          ],
        })}
      />
    );
    expect(container.querySelector(".st-sub-count")).toBeNull();
  });
});

describe("SessionTraceSubagent disclosure", () => {
  it("renders a static head with no button or chevron when the body is empty", () => {
    const { container } = render(<SessionTraceSubagent item={makeItem()} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector(".st-sub-head-static")).not.toBeNull();
    expect(container.querySelector(".st-sub-chev")).toBeNull();
    expect(container.querySelector(".st-sub-body")).toBeNull();
  });

  it("is collapsed by default and toggles the body open and closed", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({
          model: "opus",
          body: [{ kind: "task", text: "do it" }],
        })}
      />
    );
    const head = screen.getByRole("button");
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".st-sub-body")).toBeNull();
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".st-sub-info")?.textContent).toBe("opus");
    expect(container.querySelector(".st-sub-ln")?.textContent).toBe("do it");
    fireEvent.click(head);
    expect(container.querySelector(".st-sub-body")).toBeNull();
  });

  it("omits the model line when the model is null", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({ body: [{ kind: "task", text: "do it" }] })}
      />
    );
    fireEvent.click(screen.getByRole("button"));
    expect(container.querySelector(".st-sub-info")).toBeNull();
  });

  it("maps each line kind to its class and text element", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({
          body: [
            { kind: "task", text: "T" },
            { kind: "tool", text: "B", t: "1" },
            { kind: "status", text: "S" },
            { kind: "event", text: "E", t: "2" },
          ],
        })}
      />
    );
    fireEvent.click(screen.getByRole("button"));
    const lines = [...container.querySelectorAll(".st-sub-ln")];
    expect(lines.map((node) => node.className)).toEqual([
      "st-sub-ln k-task",
      "st-sub-ln k-tool",
      "st-sub-ln k-status",
      "st-sub-ln k-say",
    ]);
    expect(lines[1]?.querySelector(".st-sub-ln-t.mono")?.textContent).toBe("B");
    expect(lines[0]?.querySelector(".st-sub-ln-x")?.textContent).toBe("T");
    expect(lines[3]?.querySelector(".st-sub-ln-x")?.textContent).toBe("E");
  });

  it("adds the destructive class only on error lines", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({
          body: [
            { kind: "tool", text: "bad", t: "1", err: true },
            { kind: "tool", text: "good", t: "2", err: false },
          ],
        })}
      />
    );
    fireEvent.click(screen.getByRole("button"));
    const lines = container.querySelectorAll(".st-sub-ln");
    expect(lines[0]?.className).toContain("text-destructive");
    expect(lines[1]?.className).not.toContain("text-destructive");
  });

  it("renders duplicate body lines without collapsing them", () => {
    const { container } = render(
      <SessionTraceSubagent
        item={makeItem({
          body: [
            { kind: "tool", text: "Bash", t: "1" },
            { kind: "tool", text: "Bash", t: "1" },
            { kind: "tool", text: "Bash" },
          ],
        })}
      />
    );
    fireEvent.click(screen.getByRole("button"));
    expect(container.querySelectorAll(".st-sub-ln")).toHaveLength(3);
  });
});

describe("SessionTraceSubagent invocation anchor", () => {
  const anchor: AgentComponentInvocationAnchor = {
    kind: AgentComponentInvocationAnchorKind.Agent,
    agentId: "a1",
  };
  const body: SubagentItem["body"] = [{ kind: "task", text: "do it" }];

  it("opens and marks the target when the identity matches", () => {
    const { container } = render(
      <SessionTraceSubagent
        invocationAnchor={anchor}
        item={makeItem({ body, transcriptIdentity: { agentId: "a1" } })}
      />
    );
    expect(
      container.firstElementChild?.getAttribute("data-invocation-anchor-target")
    ).toBe("true");
    expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe(
      "true"
    );
    expect(container.querySelector(".st-sub-body")).not.toBeNull();
    fireEvent.click(screen.getByRole("button"));
    expect(container.querySelector(".st-sub-body")).not.toBeNull();
  });

  it("stays collapsed and unmarked when the identity does not match", () => {
    const { container } = render(
      <SessionTraceSubagent
        invocationAnchor={anchor}
        item={makeItem({ body, transcriptIdentity: { agentId: "other" } })}
      />
    );
    expect(
      container.firstElementChild?.hasAttribute("data-invocation-anchor-target")
    ).toBe(false);
    expect(container.querySelector(".st-sub-body")).toBeNull();
  });

  it("marks an anchored row but renders no body when it has no transcript", () => {
    const { container } = render(
      <SessionTraceSubagent
        invocationAnchor={anchor}
        item={makeItem({ transcriptIdentity: { agentId: "a1" } })}
      />
    );
    expect(
      container.firstElementChild?.getAttribute("data-invocation-anchor-target")
    ).toBe("true");
    expect(container.querySelector(".st-sub-body")).toBeNull();
  });
});

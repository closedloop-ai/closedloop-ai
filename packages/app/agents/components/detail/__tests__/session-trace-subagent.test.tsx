import type { SessionTraceItem } from "@repo/app/shared/components/session-trace/trace-groups";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionDetailTrace } from "../session-detail-trace";

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [] }),
}));

afterEach(() => {
  cleanup();
});

const SUBAGENT_BUTTON_NAME_RE = /planner/;
const SUBAGENT_A11Y_NAME_RE = /sub-agent.*planner/i;

const agentActor = {
  name: "claude-opus-4-8",
  sessionId: "s1",
  human: null,
  color: "var(--primary)",
};

function eventItem(row: number, t: string): SessionTraceItem {
  return {
    type: "event",
    _row: row,
    t,
    tMs: Date.parse(t),
    dot: "b",
    text: "Stop",
  };
}

function subagentItem(
  row: number,
  sub: string,
  body: Extract<SessionTraceItem, { type: "subagent" }>["body"],
  overrides?: Partial<Extract<SessionTraceItem, { type: "subagent" }>>
): SessionTraceItem {
  return {
    type: "subagent",
    _row: row,
    t: "00:00",
    tMs: row,
    cum: 0,
    actor: agentActor,
    sub,
    subagentType: null,
    status: "completed",
    model: "claude-opus-4-8",
    duration: null,
    tokens: null,
    cost: null,
    body,
    ...overrides,
  };
}

describe("SessionTrace sub-agent collapse", () => {
  it("collapses a sub-agent into one labeled block with an accurate event count", () => {
    const { container } = render(
      <SessionDetailTrace
        items={[
          subagentItem(1, "code-reviewer", [
            { kind: "task", text: "Review the diff" },
            { kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" },
            { kind: "event", text: "message", t: "2026-06-23T20:13:35.000Z" },
            {
              kind: "status",
              text: "completed",
              t: "2026-06-23T20:13:36.000Z",
            },
          ]),
        ]}
      />
    );

    const head = container.querySelector("button.st-sub-head");
    expect(head).not.toBeNull();
    expect(head?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".st-sub-count")?.textContent).toBe(
      "(2 events)"
    );
    expect(container.querySelector(".st-sub-body")).toBeNull();
  });

  it("expands the sub-agent block to its full trace on click", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <SessionDetailTrace
        items={[
          subagentItem(1, "planner", [
            { kind: "task", text: "Draft a plan" },
            { kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" },
            { kind: "event", text: "message", t: "2026-06-23T20:13:35.000Z" },
            {
              kind: "status",
              text: "completed",
              t: "2026-06-23T20:13:36.000Z",
            },
          ]),
        ]}
      />
    );

    expect(container.querySelector(".st-sub-count")?.textContent).toBe(
      "(2 events)"
    );

    await user.click(
      screen.getByRole("button", { name: SUBAGENT_BUTTON_NAME_RE })
    );

    const body = container.querySelector(".st-sub-body");
    expect(body).not.toBeNull();
    expect(
      container
        .querySelector("button.st-sub-head")
        ?.getAttribute("aria-expanded")
    ).toBe("true");
    expect(body?.textContent).toContain("Draft a plan");
    expect(container.querySelector(".st-sub-sum")?.textContent).not.toContain(
      "claude-opus-4-8"
    );
    expect(container.querySelector(".st-sub-info")?.textContent).toBe(
      "claude-opus-4-8"
    );
  });

  it("excludes the synthetic currentTool line from the sub-agent event count", () => {
    const { container } = render(
      <SessionDetailTrace
        items={[
          subagentItem(1, "reviewer", [
            { kind: "tool", text: "Read" },
            { kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" },
            { kind: "status", text: "running" },
          ]),
        ]}
      />
    );

    expect(container.querySelector(".st-sub-count")?.textContent).toBe(
      "(1 event)"
    );
  });

  it("singularizes the count for a single-event sub-agent run", () => {
    const { container } = render(
      <SessionDetailTrace
        items={[
          subagentItem(1, "solo", [
            { kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" },
            {
              kind: "status",
              text: "completed",
              t: "2026-06-23T20:13:36.000Z",
            },
          ]),
        ]}
      />
    );

    expect(container.querySelector(".st-sub-count")?.textContent).toBe(
      "(1 event)"
    );
  });

  it("omits the count and renders a static (non-expandable) head when a sub-agent carries no activity lines", () => {
    const { container } = render(
      <SessionDetailTrace items={[subagentItem(1, "empty", [])]} />
    );

    expect(container.querySelector("button.st-sub-head")).toBeNull();
    const staticHead = container.querySelector("div.st-sub-head-static");
    expect(staticHead).not.toBeNull();
    expect(staticHead?.getAttribute("aria-expanded")).toBeNull();
    expect(container.querySelector(".st-sub-chev")).toBeNull();
    expect(container.querySelector(".st-sub-sum")?.textContent).toBe("empty");
    expect(container.querySelector(".st-sub-count")).toBeNull();
    expect(container.querySelector(".st-sub-body")).toBeNull();
  });

  it("keeps the cost meta title on a body-less (static) merged-trace row", () => {
    const { container } = render(
      <SessionDetailTrace
        items={[
          subagentItem(1, "reviewer", [], {
            duration: null,
            tokens: null,
            cost: "$0.20",
          }),
        ]}
      />
    );

    expect(container.querySelector("div.st-sub-head-static")).not.toBeNull();
    const costPart = container.querySelector(".st-sub-meta-part.cost");
    expect(costPart?.textContent).toBe("$0.20");
    expect(costPart?.getAttribute("title")).toBe(
      "Cost attributed to this sub-agent"
    );
  });

  it("collapses a sub-agent into one summary box with name + duration/tokens/cost, no timeline by default (FEA-4172)", () => {
    const { container } = render(
      <SessionDetailTrace
        items={[
          subagentItem(
            1,
            "code-reviewer",
            [
              { kind: "task", text: "Review the diff" },
              { kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" },
              { kind: "event", text: "message", t: "2026-06-23T20:13:35.000Z" },
            ],
            { duration: "12s", tokens: "1.2k tok", cost: "$0.03" }
          ),
        ]}
      />
    );

    const heads = container.querySelectorAll("button.st-sub-head");
    expect(heads).toHaveLength(1);
    expect(container.querySelector(".st-sub-body")).toBeNull();
    expect(container.querySelector(".st-sub-sum")?.textContent).toBe(
      "code-reviewer"
    );
    const meta = container.querySelector(".st-sub-meta")?.textContent ?? "";
    expect(meta).toContain("12s");
    expect(meta).toContain("1.2k tok");
    expect(meta).toContain("$0.03");
  });

  it("renders duration · cost and drops the empty tokens part on the collapsed box (FEA-4178)", () => {
    const { container } = render(
      <SessionDetailTrace
        items={[
          subagentItem(
            1,
            "code-reviewer",
            [{ kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" }],
            { duration: "1m 30s", tokens: null, cost: "$0.20" }
          ),
        ]}
      />
    );

    const meta = container.querySelector(".st-sub-meta")?.textContent ?? "";
    expect(meta).toBe("1m 30s · $0.20");
    const costPart = container.querySelector(".st-sub-meta-part.cost");
    expect(costPart?.textContent).toBe("$0.20");
    const durationPart = container.querySelector(
      ".st-sub-meta-part:not(.cost)"
    );
    expect(durationPart?.textContent).toBe("1m 30s");
  });

  it("titles the cost part to name it as attributed, not metered, so a bare dollar amount does not overpromise (FEA-4178 whitlockk review)", () => {
    const { container } = render(
      <SessionDetailTrace
        items={[
          subagentItem(
            1,
            "code-reviewer",
            [{ kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" }],
            { duration: "1m 30s", tokens: null, cost: "$0.20" }
          ),
        ]}
      />
    );

    const costPart = container.querySelector(".st-sub-meta-part.cost");
    expect(costPart?.getAttribute("title")).toBe(
      "Cost attributed to this sub-agent"
    );
    const durationPart = container.querySelector(
      ".st-sub-meta-part:not(.cost)"
    );
    expect(durationPart?.getAttribute("title")).toBeNull();
  });

  it("omits the meta row entirely when duration, tokens, and cost are all absent (FEA-4178)", () => {
    const { container } = render(
      <SessionDetailTrace
        items={[
          subagentItem(
            1,
            "code-reviewer",
            [{ kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" }],
            { duration: null, tokens: null, cost: null }
          ),
        ]}
      />
    );

    expect(container.querySelector(".st-sub-meta")).toBeNull();
  });

  it("labels the summary with the sub-agent type when it differs from the name (FEA-4172)", () => {
    const { container } = render(
      <SessionDetailTrace
        items={[
          subagentItem(
            1,
            "reviewer",
            [{ kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" }],
            { subagentType: "code-reviewer" }
          ),
        ]}
      />
    );

    expect(container.querySelector(".st-sub-sum")?.textContent).toBe(
      "reviewer (code-reviewer)"
    );
  });

  it("announces the sub-agent kind in the disclosure's accessible name (FEA-4172 a11y)", () => {
    render(
      <SessionDetailTrace
        items={[
          subagentItem(1, "planner", [
            { kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" },
          ]),
        ]}
      />
    );

    expect(
      screen.getByRole("button", { name: SUBAGENT_A11Y_NAME_RE })
    ).toBeInTheDocument();
  });

  it("keeps the parent trace turns rendered alongside a collapsed sub-agent (FEA-4172)", () => {
    const { container } = render(
      <SessionDetailTrace
        items={[
          eventItem(0, "2026-06-23T20:13:33.000Z"),
          subagentItem(1, "planner", [
            { kind: "tool", text: "Read", t: "2026-06-23T20:13:34.000Z" },
          ]),
        ]}
      />
    );

    expect(container.querySelector(".st-sysline")).not.toBeNull();
    expect(container.querySelectorAll("button.st-sub-head")).toHaveLength(1);
    expect(container.querySelector(".st-sub-body")).toBeNull();
  });
});

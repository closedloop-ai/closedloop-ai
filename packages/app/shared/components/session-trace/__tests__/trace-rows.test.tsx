import {
  type AgentComponentInvocationAnchor,
  AgentComponentInvocationAnchorKind,
} from "@repo/api/src/types/agent-component-invocation";
import type { TurnActor, TurnItem } from "@repo/api/src/types/agent-session";
import { formatTraceCostPrecise } from "@repo/lib/sessions/trace-cost-format";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { TraceGroup } from "../trace-groups";
import { formatTraceClock } from "../trace-row-utils";
import { TraceMessageRow, TraceReasonRow } from "../trace-rows";

vi.mock("../trace-message-body", () => ({
  TraceMessageBody: ({
    text,
    traceHighlight,
    traceSelectionEnabled,
    traceRow,
  }: {
    text: string;
    traceHighlight: { kind: string } | null;
    traceSelectionEnabled: boolean;
    traceRow: number;
  }) => (
    <div
      data-highlight={traceHighlight?.kind ?? "none"}
      data-selection={String(traceSelectionEnabled)}
      data-testid="body"
      data-trace-row={traceRow}
    >
      {text}
    </div>
  ),
}));

const RAN_TOOLS_NAME = /Ran 2 tools/;
const REASONING_NAME = /Reasoning/;

type MsgGroup = Extract<TraceGroup, { kind: "msg" }>;
type ReasonGroup = Extract<TraceGroup, { kind: "reason" }>;
type ToolsItem = Extract<TurnItem, { type: "tools" }>;
type SubagentItem = Extract<TurnItem, { type: "subagent" }>;

const ACTOR: TurnActor = {
  name: "Claude",
  sessionId: "s1",
  human: null,
  color: "blue",
};
const START_MS = new Date(2026, 0, 5, 14, 5).getTime();

function textSegment(row: number, text: string, identity?: object) {
  return {
    type: "text" as const,
    text,
    row,
    traceId: "t1",
    turnId: "u1",
    transcriptIdentity: identity,
  };
}

function msgGroup(overrides: Partial<MsgGroup> = {}): MsgGroup {
  return {
    kind: "msg",
    side: "agent",
    actor: ACTOR,
    row: 3,
    segments: [textSegment(3, "hello")],
    ...overrides,
  };
}

function reasonGroup(overrides: Partial<ReasonGroup> = {}): ReasonGroup {
  return {
    kind: "reason",
    actor: ACTOR,
    row: 4,
    traceId: "t1",
    turnId: "u1",
    text: "thinking text",
    ...overrides,
  };
}

function toolsItem(overrides: Partial<ToolsItem> = {}): ToolsItem {
  return {
    type: "tools",
    _row: 7,
    t: "t",
    tMs: 0,
    endMs: 0,
    cum: 0,
    actor: ACTOR,
    summary: "Ran 2 tools",
    items: [
      { label: "Bash", detail: "ls", err: false },
      { label: "Read", detail: "", err: true },
    ],
    hasFail: false,
    failN: 0,
    cats: {},
    ...overrides,
  };
}

function subagentItem(): SubagentItem {
  return {
    type: "subagent",
    _row: 9,
    t: "t",
    tMs: 0,
    cum: 0,
    actor: ACTOR,
    sub: "Reviewer",
    subagentType: null,
    status: "done",
    model: null,
    duration: null,
    tokens: null,
    cost: null,
    body: [],
  };
}

function eventAnchor(eventId: string): AgentComponentInvocationAnchor {
  return { kind: AgentComponentInvocationAnchorKind.Event, eventId };
}

function renderMsg(
  group: MsgGroup,
  extra: Partial<Parameters<typeof TraceMessageRow>[0]> = {}
) {
  return render(
    <TraceMessageRow group={group} selectionEnabled={false} {...extra} />
  );
}

describe("TraceMessageRow", () => {
  it("marks the row active and exposes its row number", () => {
    const { container } = renderMsg(msgGroup(), { active: true });
    const root = container.firstElementChild;
    expect(root?.getAttribute("data-active")).toBe("true");
    expect(root?.getAttribute("data-row")).toBe("3");
    expect(root?.className).toContain("left");
    expect(root?.querySelector(".st-bubble")?.className).toContain("p-agent");
  });

  it("omits data-active when inactive", () => {
    const { container } = renderMsg(msgGroup());
    expect(container.firstElementChild?.hasAttribute("data-active")).toBe(
      false
    );
  });

  it("renders a human row on the right with no model, duration or cost", () => {
    const { container } = renderMsg(
      msgGroup({
        side: "human",
        model: "opus",
        startMs: START_MS,
        endMs: START_MS + 5000,
        costDelta: 1.5,
      })
    );
    expect(container.firstElementChild?.className).toContain("right");
    expect(container.querySelector(".st-bubble")?.className).toContain(
      "p-human"
    );
    expect(container.querySelector(".st-model")).toBeNull();
    expect(container.querySelector(".cost")).toBeNull();
    const lines = container.querySelectorAll(".st-gut-line");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.textContent).toBe(formatTraceClock(START_MS));
  });

  it("shows the flag reason tag and flagged class", () => {
    const { container } = renderMsg(msgGroup({ flagReason: "Needs review" }));
    expect(container.querySelector(".st-flag-tag")?.textContent).toBe(
      "Needs review"
    );
    expect(container.querySelector(".st-bubble")?.className).toContain(
      "st-flagged"
    );
  });

  it("omits the flag tag when there is no flag reason", () => {
    const { container } = renderMsg(msgGroup());
    expect(container.querySelector(".st-flag-tag")).toBeNull();
    expect(container.querySelector(".st-bubble")?.className).not.toContain(
      "st-flagged"
    );
  });

  it("shows the agent model caption", () => {
    const { container } = renderMsg(msgGroup({ model: "claude-opus" }));
    expect(container.querySelector(".st-model")?.textContent).toBe(
      "claude-opus"
    );
  });

  it("omits the model caption for an agent group with no model", () => {
    const { container } = renderMsg(msgGroup({ model: null }));
    expect(container.querySelector(".st-model")).toBeNull();
  });

  it("shows the formatted start clock and a duration of at least one second", () => {
    const { container } = renderMsg(
      msgGroup({ startMs: START_MS, endMs: START_MS + 1000 })
    );
    const lines = [...container.querySelectorAll(".st-gut-line")].map(
      (node) => node.textContent
    );
    expect(lines).toEqual([formatTraceClock(START_MS), "1.0s"]);
  });

  it("omits the duration under one second", () => {
    const { container } = renderMsg(
      msgGroup({ startMs: START_MS, endMs: START_MS + 999 })
    );
    expect(container.querySelectorAll(".st-gut-line")).toHaveLength(1);
  });

  it("omits the duration when endMs is missing", () => {
    const { container } = renderMsg(
      msgGroup({ startMs: START_MS, endMs: null })
    );
    expect(container.querySelectorAll(".st-gut-line")).toHaveLength(1);
  });

  it("omits the duration when startMs is missing", () => {
    const { container } = renderMsg(
      msgGroup({ startMs: null, endMs: START_MS, startLabel: "10am" })
    );
    const lines = [...container.querySelectorAll(".st-gut-line")].map(
      (node) => node.textContent
    );
    expect(lines).toEqual(["10am"]);
  });

  it("falls back to startLabel when startMs is missing", () => {
    const { container } = renderMsg(msgGroup({ startLabel: "9:30am" }));
    expect(container.querySelector(".st-gut-line")?.textContent).toBe("9:30am");
  });

  it("renders an empty start slot when neither startMs nor startLabel exist", () => {
    const { container } = renderMsg(msgGroup({ startLabel: null }));
    expect(container.querySelector(".st-gut-line")?.textContent).toBe("");
  });

  it("renders an empty start slot when startMs is not a valid date", () => {
    const { container } = renderMsg(
      msgGroup({ startMs: Number.NaN, startLabel: "ignored" })
    );
    expect(container.querySelector(".st-gut-line")?.textContent).toBe("");
  });

  it("shows the cost delta with a cumulative title", () => {
    const { container } = renderMsg(
      msgGroup({ costDelta: 0.25, cumulativeCost: 1.5 })
    );
    const cost = container.querySelector(".cost");
    expect(cost?.textContent).toBe(formatTraceCostPrecise(0.25));
    expect(cost?.getAttribute("title")).toContain("Cumulative:");
  });

  it("falls back to cumulative cost without a title when no delta is set", () => {
    const { container } = renderMsg(msgGroup({ cumulativeCost: 2 }));
    const cost = container.querySelector(".cost");
    expect(cost?.textContent).toBe(formatTraceCostPrecise(2));
    expect(cost?.hasAttribute("title")).toBe(false);
  });

  it("renders no cost span when there is no cost", () => {
    const { container } = renderMsg(msgGroup());
    expect(container.querySelector(".cost")).toBeNull();
  });

  it("calls renderGutterActor with the group actor", () => {
    const renderGutterActor = vi.fn(
      (actor: TurnActor): ReactNode => <i data-testid="gutter">{actor.name}</i>
    );
    renderMsg(msgGroup(), { renderGutterActor });
    expect(renderGutterActor).toHaveBeenCalledWith(ACTOR);
    expect(screen.getByTestId("gutter").textContent).toBe("Claude");
  });

  it("passes text, selection and row to the body and marks the anchor target", () => {
    const identity = { eventId: "e1" };
    const { container } = renderMsg(
      msgGroup({ segments: [textSegment(3, "hello", identity)] }),
      { selectionEnabled: true, invocationAnchor: eventAnchor("e1") }
    );
    const body = screen.getByTestId("body");
    expect(body.textContent).toBe("hello");
    expect(body.getAttribute("data-selection")).toBe("true");
    expect(body.getAttribute("data-trace-row")).toBe("3");
    expect(body.getAttribute("data-highlight")).toBe("none");
    expect(
      container
        .querySelector("[data-invocation-anchor-target]")
        ?.getAttribute("data-invocation-anchor-target")
    ).toBe("true");
  });

  it("does not mark the text target when the anchor misses", () => {
    const { container } = renderMsg(
      msgGroup({ segments: [textSegment(3, "hello", { eventId: "e1" })] }),
      { invocationAnchor: eventAnchor("other") }
    );
    expect(
      container.querySelector("[data-invocation-anchor-target]")
    ).toBeNull();
  });

  it("resolves a row highlight for the anchored segment", () => {
    renderMsg(msgGroup(), {
      highlightAnchor: {
        traceId: "t1",
        turnId: "u1",
        row: 3,
        selectedText: "zzz",
        sourceText: "different",
        startOffset: 0,
        endOffset: 3,
      },
    });
    expect(screen.getByTestId("body").getAttribute("data-highlight")).toBe(
      "row"
    );
  });

  it("renders tools and subagent segments in order alongside text", () => {
    const { container } = renderMsg(
      msgGroup({
        segments: [
          textSegment(3, "first"),
          { type: "tools", item: toolsItem() },
          { type: "subagent", item: subagentItem() },
        ],
      })
    );
    expect(screen.getByTestId("body").textContent).toBe("first");
    expect(container.querySelector(".st-tools")?.getAttribute("data-row")).toBe(
      "7"
    );
    expect(container.querySelector(".st-sub .st-sub-sum")?.textContent).toBe(
      "Reviewer"
    );
    expect(
      container
        .querySelector(".st-tools")
        ?.compareDocumentPosition(container.querySelector(".st-sub")!)
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

describe("TraceMessageRow tools segment", () => {
  function renderTools(
    item: ToolsItem,
    invocationAnchor?: AgentComponentInvocationAnchor | null
  ) {
    return renderMsg(msgGroup({ segments: [{ type: "tools", item }] }), {
      invocationAnchor,
    });
  }

  it("renders a static summary with no button or chevron when there are no tool rows", () => {
    const { container } = renderTools(toolsItem({ items: [] }));
    expect(container.querySelector(".st-tools-head-static")?.textContent).toBe(
      "Ran 2 tools"
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector(".st-tools-chev")).toBeNull();
    expect(container.querySelector(".st-tools")?.className).not.toContain(
      "open"
    );
  });

  it("is collapsed by default and toggles open to show per-call rows", () => {
    const { container } = renderTools(toolsItem());
    const head = screen.getByRole("button", { name: RAN_TOOLS_NAME });
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".st-tools-body")).toBeNull();
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".st-tools")?.className).toContain("open");
    const labels = [...container.querySelectorAll(".st-tool-label")].map(
      (node) => node.textContent
    );
    expect(labels).toEqual(["Bash", "Read"]);
    fireEvent.click(head);
    expect(container.querySelector(".st-tools-body")).toBeNull();
  });

  it("starts open when defaultOpen is set", () => {
    const { container } = renderTools(toolsItem({ defaultOpen: true }));
    expect(container.querySelector(".st-tools-body")).not.toBeNull();
  });

  it("starts open and shows the failed pill with the fail count", () => {
    const { container } = renderTools(toolsItem({ hasFail: true, failN: 3 }));
    expect(container.querySelector(".st-tools-body")).not.toBeNull();
    expect(container.querySelector(".st-tools")?.className).toContain(
      "has-fail"
    );
    expect(container.querySelector(".st-fail-pill")?.textContent).toBe(
      "3 failed"
    );
  });

  it("shows 1 failed when hasFail is set but failN is 0", () => {
    const { container } = renderTools(toolsItem({ hasFail: true, failN: 0 }));
    expect(container.querySelector(".st-fail-pill")?.textContent).toBe(
      "1 failed"
    );
  });

  it("shows no fail pill when nothing failed", () => {
    const { container } = renderTools(toolsItem());
    expect(container.querySelector(".st-fail-pill")).toBeNull();
    expect(container.querySelector(".st-tools")?.className).not.toContain(
      "has-fail"
    );
  });

  it("forces the card open when an anchored tool matches", () => {
    const { container } = renderTools(
      toolsItem({
        items: [
          {
            label: "Bash",
            detail: "ls",
            err: false,
            transcriptIdentity: { eventId: "e9" },
          },
        ],
      }),
      eventAnchor("e9")
    );
    expect(container.querySelector(".st-tools-body")).not.toBeNull();
    expect(
      container
        .querySelector(".st-toolrow-wrap")
        ?.getAttribute("data-invocation-anchor-target")
    ).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: RAN_TOOLS_NAME }));
    expect(container.querySelector(".st-tools-body")).not.toBeNull();
  });

  it("renders tool detail text and an err class on failed rows", () => {
    const { container } = renderTools(toolsItem({ defaultOpen: true }));
    const rows = container.querySelectorAll(".st-toolrow");
    expect(rows[0]?.className).not.toContain("err");
    expect(rows[1]?.className).toContain("err");
    expect(rows[0]?.querySelector(".st-tool-detail")?.textContent).toBe("ls");
    expect(rows[1]?.querySelector(".st-tool-detail")).toBeNull();
  });

  it("expands a tool row to its detail panel and collapses it again", () => {
    const { container } = renderTools(
      toolsItem({
        defaultOpen: true,
        items: [{ label: "Bash", detail: "ls", err: false, input: "ls -la" }],
      })
    );
    const row = container.querySelector(".st-toolrow") as HTMLElement;
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".st-toolrow-detail")).toBeNull();
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    const detail = container.querySelector(".st-toolrow-detail") as HTMLElement;
    expect(within(detail).getByText("ls -la")).toBeTruthy();
    expect(container.querySelector(".st-toolrow-wrap")?.className).toContain(
      "open"
    );
    fireEvent.click(row);
    expect(container.querySelector(".st-toolrow-detail")).toBeNull();
  });
});

describe("TraceReasonRow", () => {
  function renderReason(
    group: ReasonGroup,
    extra: Partial<Parameters<typeof TraceReasonRow>[0]> = {}
  ) {
    return render(
      <TraceReasonRow group={group} selectionEnabled={false} {...extra} />
    );
  }

  it("is open by default, shows the body and toggles closed and open", () => {
    renderReason(reasonGroup());
    const head = screen.getByRole("button", { name: REASONING_NAME });
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("body").textContent).toBe("thinking text");
    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("body")).toBeNull();
    fireEvent.click(head);
    expect(screen.getByTestId("body").textContent).toBe("thinking text");
  });

  it("flags active and row on the root", () => {
    const { container } = renderReason(reasonGroup(), { active: true });
    expect(container.firstElementChild?.getAttribute("data-active")).toBe(
      "true"
    );
    expect(container.firstElementChild?.getAttribute("data-row")).toBe("4");
  });

  it("omits data-active when inactive", () => {
    const { container } = renderReason(reasonGroup());
    expect(container.firstElementChild?.hasAttribute("data-active")).toBe(
      false
    );
  });

  it("shows the model caption even while collapsed", () => {
    const { container } = renderReason(reasonGroup({ model: "opus" }));
    fireEvent.click(screen.getByRole("button", { name: REASONING_NAME }));
    expect(container.querySelector(".st-model")?.textContent).toBe("opus");
  });

  it("omits the model caption without a model", () => {
    const { container } = renderReason(reasonGroup());
    expect(container.querySelector(".st-model")).toBeNull();
  });

  it("marks the anchor target from the transcript identity", () => {
    const { container } = renderReason(
      reasonGroup({ transcriptIdentity: { eventId: "e5" } }),
      { invocationAnchor: eventAnchor("e5") }
    );
    expect(
      container.firstElementChild?.getAttribute("data-invocation-anchor-target")
    ).toBe("true");
  });

  it("does not mark the anchor target when it does not match", () => {
    const { container } = renderReason(
      reasonGroup({ transcriptIdentity: { eventId: "e5" } }),
      { invocationAnchor: eventAnchor("nope") }
    );
    expect(
      container.firstElementChild?.hasAttribute("data-invocation-anchor-target")
    ).toBe(false);
  });

  it("resolves an exact highlight when the anchor matches the text", () => {
    renderReason(reasonGroup(), {
      selectionEnabled: true,
      highlightAnchor: {
        traceId: "t1",
        turnId: "u1",
        row: 4,
        selectedText: "think",
        sourceText: "thinking text",
        startOffset: 0,
        endOffset: 5,
      },
    });
    const body = screen.getByTestId("body");
    expect(body.getAttribute("data-highlight")).toBe("exact");
    expect(body.getAttribute("data-selection")).toBe("true");
  });

  it("renders the formatted start clock, startLabel fallback, and empty slot", () => {
    const first = renderReason(reasonGroup({ startMs: START_MS }));
    expect(first.container.querySelector(".st-gut-line")?.textContent).toBe(
      formatTraceClock(START_MS)
    );
    first.unmount();
    const second = renderReason(reasonGroup({ startLabel: "8am" }));
    expect(second.container.querySelector(".st-gut-line")?.textContent).toBe(
      "8am"
    );
    second.unmount();
    const third = renderReason(reasonGroup());
    expect(third.container.querySelector(".st-gut-line")?.textContent).toBe("");
  });

  it("calls renderGutterActor with the actor", () => {
    const renderGutterActor = vi.fn((): ReactNode => null);
    renderReason(reasonGroup(), { renderGutterActor });
    expect(renderGutterActor).toHaveBeenCalledWith(ACTOR);
  });
});

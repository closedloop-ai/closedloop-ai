import { GRAPH_RESET_EVENT } from "@repo/design-system/components/ui/primitives/graph-events";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act, useEffect, useRef, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DashboardCard } from "../dashboard-card";
import { ExpandableWidget } from "../expandable-widget";

const WIDGET_TEXT = "widget body content";
const CLOSE_BUTTON_NAME_REGEX = /close/i;
const REPO_TOOLTIP_TEXT = "org/repo-name";

describe("ExpandableWidget", () => {
  it("renders a keyboard-focusable, aria-labeled corner expand control per widget", () => {
    render(
      <ExpandableWidget title="Model Usage">
        <div>{WIDGET_TEXT}</div>
      </ExpandableWidget>
    );

    const trigger = screen.getByRole("button", { name: "Expand Model Usage" });
    expect(trigger).toBeInTheDocument();
    expect(trigger).not.toHaveAttribute("tabindex", "-1");
    expect(screen.getByText(WIDGET_TEXT)).toBeInTheDocument();
  });

  it("keeps the expand control discoverable on touch: hover-reveal on fine pointers, always visible on coarse pointers", () => {
    render(
      <ExpandableWidget title="Model Usage">
        <div>{WIDGET_TEXT}</div>
      </ExpandableWidget>
    );

    const trigger = screen.getByRole("button", { name: "Expand Model Usage" });
    expect(trigger).toHaveClass("opacity-0", "group-hover:opacity-100");
    expect(trigger).toHaveClass("pointer-coarse:opacity-100");
  });

  it("opens a modal dialog with the same widget content on activation", async () => {
    const user = userEvent.setup();
    render(
      <ExpandableWidget title="Autonomy Trend">
        <div>{WIDGET_TEXT}</div>
      </ExpandableWidget>
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Expand Autonomy Trend" })
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText(WIDGET_TEXT)).toBeInTheDocument();
    expect(within(dialog).getByText("Autonomy Trend")).toBeInTheDocument();
  });

  it("dismisses the modal via the design-system close button", async () => {
    const user = userEvent.setup();
    render(
      <ExpandableWidget title="Event Activity">
        <div>{WIDGET_TEXT}</div>
      </ExpandableWidget>
    );

    await user.click(
      screen.getByRole("button", { name: "Expand Event Activity" })
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: CLOSE_BUTTON_NAME_REGEX })
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("dismisses the modal via the Escape key (design-system focus-trap/Esc)", async () => {
    const user = userEvent.setup();
    render(
      <ExpandableWidget title="Agent Collaboration">
        <div>{WIDGET_TEXT}</div>
      </ExpandableWidget>
    );

    await user.click(
      screen.getByRole("button", { name: "Expand Agent Collaboration" })
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the modal heading sr-only when the content owns its title (no double heading)", async () => {
    const user = userEvent.setup();
    render(
      <ExpandableWidget title="Recent Sessions" titleInContent>
        <div>
          <h2>Recent Sessions</h2>
          {WIDGET_TEXT}
        </div>
      </ExpandableWidget>
    );

    await user.click(
      screen.getByRole("button", { name: "Expand Recent Sessions" })
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleName("Recent Sessions");
    const srTitle = within(dialog)
      .getAllByText("Recent Sessions")
      .find((el) => el.closest('[data-slot="dialog-header"]'));
    expect(srTitle?.closest('[data-slot="dialog-header"]')).toHaveClass(
      "sr-only"
    );
  });
});

describe("ExpandableWidget single-instance state continuity (FEA-3700)", () => {
  function StatefulWidget({
    onMount,
    onSubscribe,
  }: {
    onMount: () => void;
    onSubscribe: () => void;
  }) {
    const [timeframe, setTimeframe] = useState("7d");
    const mounted = useRef(false);
    if (!mounted.current) {
      mounted.current = true;
      onMount();
    }
    useEffect(() => {
      onSubscribe();
    }, [onSubscribe]);
    return (
      <div id="widget-panel">
        <span data-testid="timeframe">{timeframe}</span>
        <button onClick={() => setTimeframe("30d")} type="button">
          Set 30d
        </button>
      </div>
    );
  }

  it("keeps one mounted instance and preserves control state across expand → interact → collapse", async () => {
    const user = userEvent.setup();
    const onMount = vi.fn();
    const onSubscribe = vi.fn();

    render(
      <ExpandableWidget title="Model Usage">
        <StatefulWidget onMount={onMount} onSubscribe={onSubscribe} />
      </ExpandableWidget>
    );

    expect(onMount).toHaveBeenCalledTimes(1);
    expect(onSubscribe).toHaveBeenCalledTimes(1);

    const mountsAtRest = onMount.mock.calls.length;
    const subsAtRest = onSubscribe.mock.calls.length;

    await user.click(screen.getByRole("button", { name: "Set 30d" }));
    expect(screen.getByTestId("timeframe")).toHaveTextContent("30d");

    await user.click(
      screen.getByRole("button", { name: "Expand Model Usage" })
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByTestId("timeframe")).toHaveTextContent("30d");
    expect(onMount).toHaveBeenCalledTimes(mountsAtRest);
    expect(onSubscribe).toHaveBeenCalledTimes(subsAtRest);

    expect(within(dialog).getByTestId("timeframe")).toBeInTheDocument();
    expect(screen.getAllByTestId("timeframe")).toHaveLength(1);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    expect(screen.getByTestId("timeframe")).toHaveTextContent("30d");
    expect(mountsAtRest).toBe(1);
    expect(subsAtRest).toBe(1);
    expect(onMount).toHaveBeenCalledTimes(mountsAtRest);
    expect(onSubscribe).toHaveBeenCalledTimes(subsAtRest);
  });

  it("keeps the collapsed card side a plain block (no flex-1 stretch) so the overview grid is unchanged", () => {
    const noop = vi.fn();
    const { container } = render(
      <ExpandableWidget title="Model Usage">
        <StatefulWidget onMount={noop} onSubscribe={noop} />
      </ExpandableWidget>
    );

    const outerWrapper =
      container.querySelector<HTMLElement>(".group.relative");
    expect(outerWrapper).not.toBeNull();
    expect(outerWrapper).not.toHaveClass("flex");
    expect(outerWrapper).not.toHaveClass("flex-1");

    const cardSlot = outerWrapper?.firstElementChild;
    expect(cardSlot).not.toBeNull();
    expect(cardSlot?.querySelector("#widget-panel")).not.toBeNull();
    expect(cardSlot).not.toHaveClass("flex");
    expect(cardSlot).not.toHaveClass("flex-1");

    const host = container.querySelector("#widget-panel")?.parentElement;
    expect(host).not.toBeNull();
    expect(host).not.toHaveClass("flex");
    expect(host).not.toHaveClass("flex-col");
    expect(host).not.toHaveClass("flex-1");
  });

  it("makes the host a fill-the-dialog flex column only while expanded", async () => {
    const user = userEvent.setup();
    const noop = vi.fn();
    const { container } = render(
      <ExpandableWidget title="Model Usage">
        <StatefulWidget onMount={noop} onSubscribe={noop} />
      </ExpandableWidget>
    );

    const collapsedHost =
      container.querySelector("#widget-panel")?.parentElement;
    expect(collapsedHost).not.toHaveClass("flex");

    await user.click(
      screen.getByRole("button", { name: "Expand Model Usage" })
    );
    const dialog = screen.getByRole("dialog");
    const expandedHost = within(dialog)
      .getByTestId("timeframe")
      .closest("#widget-panel")?.parentElement;
    expect(expandedHost).not.toBeNull();
    expect(expandedHost).toHaveClass("flex", "flex-1", "flex-col", "min-h-0");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const revertedHost =
      container.querySelector("#widget-panel")?.parentElement;
    expect(revertedHost).not.toHaveClass("flex");
    expect(revertedHost).not.toHaveClass("flex-col");
    expect(revertedHost).not.toHaveClass("flex-1");
  });

  it("forwards contentClassName down the card-slot → host chain so a definite height reaches the wrapped content", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ExpandableWidget contentClassName="h-full" title="Model Usage">
        <div id="widget-panel">{WIDGET_TEXT}</div>
      </ExpandableWidget>
    );

    const cardSlot =
      container.querySelector<HTMLElement>(
        ".group.relative"
      )?.firstElementChild;
    expect(cardSlot).toHaveClass("h-full");
    const host = container.querySelector("#widget-panel")?.parentElement;
    expect(host).toHaveClass("h-full");

    await user.click(
      screen.getByRole("button", { name: "Expand Model Usage" })
    );
    await user.keyboard("{Escape}");
    const revertedHost =
      container.querySelector("#widget-panel")?.parentElement;
    expect(revertedHost).toHaveClass("h-full");
  });

  it("mounts the widget content exactly once — no duplicate element IDs while expanded", async () => {
    const user = userEvent.setup();
    const noop = vi.fn();

    const { container } = render(
      <ExpandableWidget title="Model Usage">
        <StatefulWidget onMount={noop} onSubscribe={noop} />
      </ExpandableWidget>
    );

    await user.click(
      screen.getByRole("button", { name: "Expand Model Usage" })
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    const withId = container.ownerDocument.querySelectorAll("#widget-panel");
    expect(withId).toHaveLength(1);

    expect(screen.getAllByTestId("timeframe")).toHaveLength(1);
  });
});

describe("DashboardCard expand affordance", () => {
  it("derives the expand control from the card title", () => {
    render(
      <DashboardCard title="Recent Sessions">
        <div>{WIDGET_TEXT}</div>
      </DashboardCard>
    );

    expect(
      screen.getByRole("button", { name: "Expand Recent Sessions" })
    ).toBeInTheDocument();
  });

  it("uses an explicit expandLabel for title-less cards", () => {
    render(
      <DashboardCard expandLabel="Event Activity">
        <div>{WIDGET_TEXT}</div>
      </DashboardCard>
    );

    expect(
      screen.getByRole("button", { name: "Expand Event Activity" })
    ).toBeInTheDocument();
  });
});

describe("DashboardCard content-owned title (FEA-4016)", () => {
  const CHART_HEADING = "Agent Collaboration Network";

  it("keeps the expanded modal heading sr-only when the chart content owns its title, so only one title is visible", async () => {
    const user = userEvent.setup();
    render(
      <DashboardCard
        contentHasOwnTitle
        expandLabel="Agent Collaboration"
        fixedHeightClassName="h-[340px]"
      >
        <h2>{CHART_HEADING}</h2>
        <div>{WIDGET_TEXT}</div>
      </DashboardCard>
    );

    await user.click(
      screen.getByRole("button", { name: "Expand Agent Collaboration" })
    );
    const dialog = screen.getByRole("dialog");

    expect(dialog).toHaveAccessibleName("Agent Collaboration");
    const srTitle = within(dialog)
      .getAllByText("Agent Collaboration")
      .find((el) => el.closest('[data-slot="dialog-header"]'));
    expect(srTitle?.closest('[data-slot="dialog-header"]')).toHaveClass(
      "sr-only"
    );

    const visibleTitles = within(dialog)
      .getAllByRole("heading")
      .filter((el) => !el.closest(".sr-only"));
    expect(visibleTitles).toHaveLength(1);
    expect(visibleTitles[0]).toHaveTextContent(CHART_HEADING);
  });

  it("still shows a visible modal DialogTitle for a plain content widget (no contentHasOwnTitle)", async () => {
    const user = userEvent.setup();
    render(
      <DashboardCard expandLabel="Event Activity">
        <div>{WIDGET_TEXT}</div>
      </DashboardCard>
    );

    await user.click(
      screen.getByRole("button", { name: "Expand Event Activity" })
    );
    const dialog = screen.getByRole("dialog");

    const title = within(dialog)
      .getAllByText("Event Activity")
      .find((el) => el.closest('[data-slot="dialog-header"]'));
    expect(title?.closest('[data-slot="dialog-header"]')).not.toHaveClass(
      "sr-only"
    );
  });

  it("reserves the close-button gutter on the expanded content when the header is sr-only", async () => {
    const user = userEvent.setup();
    render(
      <DashboardCard contentHasOwnTitle expandLabel="Event Activity">
        <h2>Event Activity</h2>
        <div>{WIDGET_TEXT}</div>
      </DashboardCard>
    );

    await user.click(
      screen.getByRole("button", { name: "Expand Event Activity" })
    );
    const dialog = screen.getByRole("dialog");
    const expandedSlot = within(dialog)
      .getByText(WIDGET_TEXT)
      .closest(".overflow-auto");
    expect(expandedSlot).toHaveClass("pr-8");
  });

  it("does not reserve the gutter when the modal header stays visible", async () => {
    const user = userEvent.setup();
    render(
      <DashboardCard expandLabel="Event Activity">
        <div>{WIDGET_TEXT}</div>
      </DashboardCard>
    );

    await user.click(
      screen.getByRole("button", { name: "Expand Event Activity" })
    );
    const dialog = screen.getByRole("dialog");
    const expandedSlot = within(dialog)
      .getByText(WIDGET_TEXT)
      .closest(".overflow-auto");
    expect(expandedSlot).not.toHaveClass("pr-8");
  });
});

describe("DashboardCard fixed-height chart cards fill when expanded (FEA-3944)", () => {
  it("keeps the compact fixed band on the collapsed grid card", () => {
    const { container } = render(
      <DashboardCard expandLabel="Model Usage" fixedHeightClassName="h-[340px]">
        <div id="chart-body">{WIDGET_TEXT}</div>
      </DashboardCard>
    );

    const cardContent = container.querySelector<HTMLElement>(
      '[data-slot="card-content"]'
    );
    expect(cardContent).not.toBeNull();
    expect(cardContent).toHaveClass("h-[340px]");
    expect(cardContent).not.toHaveClass("flex-1");

    const card = container.querySelector<HTMLElement>('[data-slot="card"]');
    expect(card).not.toHaveClass("h-full");

    expect(
      screen.getByRole("button", { name: "Expand Model Usage" })
    ).toBeInTheDocument();
  });

  it("relocates the fill card into the dialog so the chart body grows to full height", async () => {
    const user = userEvent.setup();
    render(
      <DashboardCard
        expandLabel="Agent Collaboration"
        fixedHeightClassName="h-[340px]"
      >
        <div id="chart-body">{WIDGET_TEXT}</div>
      </DashboardCard>
    );

    await user.click(
      screen.getByRole("button", { name: "Expand Agent Collaboration" })
    );

    const dialog = screen.getByRole("dialog");
    const card = within(dialog)
      .getByText(WIDGET_TEXT)
      .closest('[data-slot="card"]');
    expect(card).toHaveClass("flex", "h-full", "flex-col");
    const cardContent = card?.querySelector('[data-slot="card-content"]');
    expect(cardContent).toHaveClass("min-h-0", "flex-1");
    expect(cardContent).not.toHaveClass("h-[340px]");

    const host = card?.parentElement;
    expect(host).toHaveClass("flex", "flex-1", "min-h-0");
  });

  it("leaves body-sized cards (no fixed band) at their natural content height", () => {
    const { container } = render(
      <DashboardCard contentClassName="p-2" title="Recent Sessions">
        <div>{WIDGET_TEXT}</div>
      </DashboardCard>
    );

    const card = container.querySelector<HTMLElement>('[data-slot="card"]');
    expect(card).not.toHaveClass("h-full");
    const cardContent = container.querySelector<HTMLElement>(
      '[data-slot="card-content"]'
    );
    expect(cardContent).not.toHaveClass("flex-1");
  });
});

describe("ExpandableWidget dismisses frozen tooltips on expand/collapse (FEA-3944)", () => {
  function RepoChip() {
    return (
      <div>
        <button type="button">Row action</button>
        <Tooltip delayDuration={0}>
          <TooltipTrigger asChild>
            <button type="button">2</button>
          </TooltipTrigger>
          <TooltipContent>{REPO_TOOLTIP_TEXT}</TooltipContent>
        </Tooltip>
      </div>
    );
  }

  function openTooltipStates(): string[] {
    return Array.from(
      document.querySelectorAll('[data-slot="tooltip-content"]')
    )
      .map((el) => el.getAttribute("data-state"))
      .filter((state): state is string => state !== null && state !== "closed");
  }

  it("closes a hover tooltip that was open at the moment of expand", async () => {
    const user = userEvent.setup();
    render(
      <DashboardCard title="Recent Sessions">
        <RepoChip />
      </DashboardCard>
    );

    await user.hover(screen.getByRole("button", { name: "2" }));
    expect(
      (await screen.findAllByText(REPO_TOOLTIP_TEXT)).length
    ).toBeGreaterThan(0);
    expect(openTooltipStates().length).toBeGreaterThan(0);

    await user.click(
      screen.getByRole("button", { name: "Expand Recent Sessions" })
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(openTooltipStates()).toHaveLength(0);
  });

  it("closes a hover tooltip open in the modal when the widget is collapsed", async () => {
    const user = userEvent.setup();
    render(
      <DashboardCard title="Recent Sessions">
        <RepoChip />
      </DashboardCard>
    );

    await user.click(
      screen.getByRole("button", { name: "Expand Recent Sessions" })
    );
    const dialog = screen.getByRole("dialog");

    await user.hover(within(dialog).getByRole("button", { name: "2" }));
    expect(
      (await screen.findAllByText(REPO_TOOLTIP_TEXT)).length
    ).toBeGreaterThan(0);
    expect(openTooltipStates().length).toBeGreaterThan(0);

    await user.click(
      screen.getByRole("button", { name: CLOSE_BUTTON_NAME_REGEX })
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(openTooltipStates()).toHaveLength(0);
  });
});

describe("ExpandableWidget resets the Graph tooltip/highlight on expand/collapse (FEA-3944)", () => {
  function countGraphResets(run: () => Promise<void>): Promise<number> {
    let resets = 0;
    const listener = () => {
      resets += 1;
    };
    document.addEventListener(GRAPH_RESET_EVENT, listener);
    return run()
      .then(() => resets)
      .finally(() => {
        document.removeEventListener(GRAPH_RESET_EVENT, listener);
      });
  }

  it("dispatches a graph reset when expanding", async () => {
    const user = userEvent.setup();
    render(
      <DashboardCard title="Agent Collaboration">{WIDGET_TEXT}</DashboardCard>
    );

    const resets = await countGraphResets(async () => {
      await user.click(
        screen.getByRole("button", { name: "Expand Agent Collaboration" })
      );
    });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(resets).toBeGreaterThan(0);
  });

  it("dispatches a graph reset when collapsing", async () => {
    const user = userEvent.setup();
    render(
      <DashboardCard title="Agent Collaboration">{WIDGET_TEXT}</DashboardCard>
    );
    await user.click(
      screen.getByRole("button", { name: "Expand Agent Collaboration" })
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    const resets = await countGraphResets(async () => {
      await user.click(
        screen.getByRole("button", { name: CLOSE_BUTTON_NAME_REGEX })
      );
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(resets).toBeGreaterThan(0);
  });
});

describe("ExpandableWidget hydration", () => {
  it("hydrates its server HTML without a mismatch, then shows the content in the card slot", () => {
    const widget = (
      <ExpandableWidget title="Recent Synced Sessions">
        <div>{WIDGET_TEXT}</div>
      </ExpandableWidget>
    );
    const serverHtml = renderToString(widget);
    const container = document.createElement("div");
    container.innerHTML = serverHtml;
    document.body.append(container);
    const onRecoverableError = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    try {
      act(() => {
        root = hydrateRoot(container, widget, { onRecoverableError });
      });

      expect(onRecoverableError).not.toHaveBeenCalled();
      const cardSlot = container.querySelector(".group > .min-w-0");
      expect(cardSlot).not.toBeNull();
      expect(
        within(cardSlot as HTMLElement).getByText(WIDGET_TEXT)
      ).toBeInTheDocument();
    } finally {
      act(() => root?.unmount());
      container.remove();
    }
  });
});

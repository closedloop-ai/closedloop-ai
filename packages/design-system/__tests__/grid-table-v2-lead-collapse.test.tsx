import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import {
  GROUPED_ROW_LEAD_INSET_CLASS,
  GROUPED_ROW_LEAD_PADDING_CLASS,
  GROUPED_TREE_ROW_LEAD_INSET_CLASS,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2-grouped-rows";
import {
  canCollapseGridLead,
  resolveGridLeadCollapse,
} from "@closedloop-ai/design-system/lib/grid-table-v2-lead-collapse";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { compile } from "tailwindcss";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stubContainerWidthPx } from "./fixtures/container-width";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("pinned lead collapse", () => {
  it.each([
    [0, 0, false],
    [1, 1, false],
    [36, 36, false],
    [149, 149, false],
    [150, 150, true],
    [320, 150, true],
  ])("at offset %i shifts the lead by %i", (scrollLeft, shift, collapsed) => {
    expect(resolveGridLeadCollapse(250, scrollLeft, 100)).toEqual({
      width: 100,
      shift,
      collapsed,
    });
  });

  it("does not grow a saved lead below the collapse width", () => {
    expect(resolveGridLeadCollapse(80, 0, 100)).toEqual({
      width: 80,
      shift: 0,
      collapsed: false,
    });
    expect(resolveGridLeadCollapse(80, 500, 100)).toEqual({
      width: 80,
      shift: 0,
      collapsed: true,
    });
  });

  it.each([
    {
      band: "regular",
      inset: GROUPED_ROW_LEAD_INSET_CLASS,
      rest: 44,
      first: 43,
    },
    {
      band: "tree",
      inset: GROUPED_TREE_ROW_LEAD_INSET_CLASS,
      rest: 12,
      first: 12,
    },
  ])(
    "interpolates grouped lead padding from the $band band inset",
    async ({ inset, rest, first }) => {
      const css = readFileSync(
        resolve(
          import.meta.dirname,
          "../styles/grid-table-v2-lead-collapse.css"
        ),
        "utf8"
      );
      const compiler = await compile(`
      @theme { --spacing: 4px; }
      @tailwind utilities;
      :root { --icon-lg: 24px; --density-cozy: 8px; }
      ${css}
    `);
      const sheet = document.createElement("style");
      sheet.textContent = compiler.build([
        inset,
        GROUPED_ROW_LEAD_PADDING_CLASS,
      ]);
      document.head.append(sheet);
      try {
        render(
          <div data-grid-lead-collapse="" data-testid="grouped-grid">
            <div className={inset} data-grid-grouped-rows="">
              <div data-grid-row="">
                <div data-grid-lead-cell="" data-testid="grouped-lead" />
              </div>
              <div
                className={GROUPED_ROW_LEAD_PADDING_CLASS}
                data-testid="loading-lead"
              />
            </div>
          </div>
        );
        const grid = screen.getByTestId("grouped-grid");
        const lead = screen.getByTestId("grouped-lead");
        const loadingLead = screen.getByTestId("loading-lead");
        expect(paddingLeftPx(lead)).toBe(rest);
        expect(paddingLeftPx(loadingLead)).toBe(44);

        grid.setAttribute("data-grid-lead-shifting", "");
        expect(paddingLeftPx(lead)).toBe(rest);
        grid.style.setProperty("--grid-lead-shift", "1px");
        expect(paddingLeftPx(lead)).toBe(first);
        grid.style.setProperty("--grid-lead-shift", "40px");
        expect(paddingLeftPx(lead)).toBe(12);

        grid.style.setProperty("--grid-lead-shift", "10px");
        grid.setAttribute("data-grid-lead-collapsed", "");
        expect(paddingLeftPx(lead)).toBe(12);
        expect(paddingLeftPx(loadingLead)).toBe(44);

        grid.removeAttribute("data-grid-lead-collapsed");
        grid.removeAttribute("data-grid-lead-shifting");
        grid.style.removeProperty("--grid-lead-shift");
        expect(paddingLeftPx(lead)).toBe(rest);
      } finally {
        sheet.remove();
      }
    }
  );

  it.each([
    { collapsedWidth: undefined },
    { isNarrowViewport: false },
    { isNarrowList: true },
    { pinsLead: false },
    { showsCards: true },
  ])("requires every activation condition: %j", (override) => {
    expect(
      canCollapseGridLead({
        collapsedWidth: 100,
        isNarrowViewport: true,
        isNarrowList: false,
        pinsLead: true,
        showsCards: false,
        ...override,
      })
    ).toBe(false);
  });

  it.each([
    { narrow: true, optIn: true, active: true },
    { narrow: true, optIn: false, active: false },
    { narrow: false, optIn: true, active: false },
  ])(
    "wires collapse only for an opted-in narrow grid: %j",
    ({ narrow, optIn, active }) => {
      vi.stubGlobal(
        "matchMedia",
        (media: string): MediaQueryList => ({
          addEventListener: vi.fn(),
          addListener: vi.fn(),
          dispatchEvent: vi.fn(),
          matches: narrow,
          media,
          onchange: null,
          removeEventListener: vi.fn(),
          removeListener: vi.fn(),
        })
      );
      const releaseWidth = stubContainerWidthPx(390);
      const scrollport = document.createElement("div");
      const attached = render(
        <GridTableV2
          collapsePinnedLead={optIn ? { width: 100, scrollport } : undefined}
          columns={[{ id: "status", label: "Status" }]}
          getRowId={(item) => item}
          gridTemplateColumns="250px 180px"
          items={["Rewrite the schedule"]}
          leadingLabel="Name"
          mode="expanded"
          pinLeadColumn
          renderCell={() => "Ready"}
          renderLead={(item) => item}
        />,
        { container: document.body.appendChild(scrollport) }
      );
      try {
        const grid = screen.getByRole("grid");
        expect(grid.hasAttribute("data-grid-lead-collapse")).toBe(active);
        expect(screen.getByRole("columnheader", { name: "Name" })).toHaveClass(
          "sticky"
        );
        act(() => attached.unmount());
        expect(grid).not.toHaveAttribute("data-grid-lead-collapse");
      } finally {
        releaseWidth();
      }
    }
  );

  it("keeps the utility rail pinned beside the collapsed lead", async () => {
    const matchMedia = globalThis.matchMedia;
    vi.stubGlobal("matchMedia", (media: string) => ({
      ...matchMedia(media),
      matches: true,
    }));
    const releaseWidth = stubContainerWidthPx(390);
    const scrollport = document.body.appendChild(document.createElement("div"));
    try {
      render(
        <GridTableV2
          collapsePinnedLead={{ width: 100, scrollport }}
          columns={[{ id: "status", label: "Status" }]}
          getRowId={(item) => item}
          gridTemplateColumns="84px 376px 240px"
          items={["Rewrite the schedule"]}
          leadingLabel="Name"
          mode="expanded"
          pinLeadColumn
          renderCell={() => "Ready"}
          renderLead={(item) => item}
          renderLeadingUtility={() => (
            <>
              <button type="button">Select row</button>
              <button type="button">Favorite</button>
            </>
          )}
          renderLeadingUtilityInWide
        />,
        { container: scrollport }
      );
      const grid = screen.getByRole("grid");
      const utilityHeader = screen.getByRole("columnheader", {
        name: "Actions",
      });
      const utilityCell = screen.getByRole("button", {
        name: "Favorite",
      }).parentElement;
      expect(utilityCell).toContainElement(
        screen.getByRole("button", { name: "Select row" })
      );
      const leadHeader = screen.getByRole("columnheader", { name: "Name" });
      const leadCell = screen
        .getByText("Rewrite the schedule")
        .closest("[data-grid-lead-cell]");

      scrollport.scrollLeft = 25;
      fireEvent.scroll(scrollport);
      await waitFor(() => expect(grid).toHaveStyle("--grid-lead-shift: 25px"));
      expect(grid).not.toHaveAttribute("data-grid-lead-collapsed");

      scrollport.scrollLeft = 300;
      fireEvent.scroll(scrollport);
      await waitFor(() =>
        expect(grid).toHaveAttribute("data-grid-lead-collapsed")
      );

      for (const utility of [utilityHeader, utilityCell]) {
        expect.soft(utility).toHaveClass("sticky", "left-0");
      }
      for (const lead of [leadHeader, leadCell]) {
        expect.soft(lead).toHaveStyle({ left: "84px" });
      }

      scrollport.scrollLeft = 0;
      fireEvent.scroll(scrollport);
      await waitFor(() =>
        expect(grid).not.toHaveAttribute("data-grid-lead-collapsed")
      );
      expect(utilityCell).toHaveClass("sticky", "left-0");
    } finally {
      releaseWidth();
    }
  });

  it.each([true, false])(
    "reclaims grouped and subgroup tree lead insets only with opt-in %s",
    async (optIn) => {
      const matchMedia = globalThis.matchMedia;
      vi.stubGlobal("matchMedia", (media: string) => ({
        ...matchMedia(media),
        matches: true,
      }));
      const releaseWidth = stubContainerWidthPx(390);
      const scrollport = document.body.appendChild(
        document.createElement("div")
      );
      try {
        render(
          <GridTableV2
            collapsePinnedLead={optIn ? { width: 100, scrollport } : undefined}
            columns={[{ id: "status", label: "Status" }]}
            defaultExpandedRowIds={["Parent"]}
            getChildren={(item) => (item === "Parent" ? ["Child"] : undefined)}
            getRowId={(item) => item}
            gridTemplateColumns="250px 180px"
            groups={[
              { key: "flat", label: "Flat group", items: ["Regular"] },
              {
                key: "group",
                label: "Outer group",
                items: [],
                subgroups: [
                  { key: "subgroup", label: "Subgroup", items: ["Parent"] },
                ],
              },
            ]}
            items={[]}
            leadingLabel="Name"
            mode="expanded"
            pinLeadColumn
            renderCell={() => "Ready"}
            renderLead={(item) => item}
          />,
          { container: scrollport }
        );
        const grid = screen.getByRole("treegrid");
        const leads = [...grid.querySelectorAll(GROUP_LEAD_SELECTOR)];
        const leadsInState = (state: "shifting" | "collapsed") => [
          ...grid.querySelectorAll(
            `[data-grid-lead-${state}] ${GROUP_LEAD_SELECTOR}`
          ),
        ];
        expect(leads.map((lead) => lead.textContent)).toEqual([
          "Regular",
          "Parent",
          "Child",
        ]);
        expect(leads[0]?.closest("[data-grid-grouped-rows]")).toHaveClass(
          GROUPED_TREE_ROW_LEAD_INSET_CLASS
        );
        expect(leadsInState("shifting")).toEqual([]);

        scrollport.scrollLeft = 60;
        fireEvent.scroll(scrollport);
        await waitFor(() =>
          expect(leadsInState("shifting")).toEqual(optIn ? leads : [])
        );

        scrollport.scrollLeft = 200;
        fireEvent.scroll(scrollport);
        await waitFor(() =>
          expect(leadsInState("collapsed")).toEqual(optIn ? leads : [])
        );

        scrollport.scrollLeft = 0;
        fireEvent.scroll(scrollport);
        await waitFor(() => expect(leadsInState("shifting")).toEqual([]));
        expect(leads[0]?.closest("[data-grid-grouped-rows]")).toHaveClass(
          GROUPED_TREE_ROW_LEAD_INSET_CLASS
        );
      } finally {
        releaseWidth();
      }
    }
  );
});

const GROUP_LEAD_SELECTOR =
  "[data-grid-grouped-rows] [data-grid-row] > [data-grid-lead-cell]";

const CSS_VARIABLE = /var\((--[\w-]+)(?:,\s*([^()]+))?\)/g;

/** Resolve the variables jsdom leaves in computed padding, then let CSSOM reduce the math. */
function paddingLeftPx(element: HTMLElement): number {
  const style = globalThis.getComputedStyle(element);
  const probe = document.createElement("div");
  probe.style.paddingLeft = resolveCssVariables(style.paddingLeft, style);
  return Number.parseFloat(probe.style.paddingLeft.replace("calc(", ""));
}

function resolveCssVariables(
  value: string,
  style: CSSStyleDeclaration
): string {
  return value.replace(CSS_VARIABLE, (_, name: string, fallback = "") =>
    resolveCssVariables(style.getPropertyValue(name).trim() || fallback, style)
  );
}

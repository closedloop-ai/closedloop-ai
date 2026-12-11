import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { METRIC_INFO } from "../../lib/metric-info";
import { InfoTip } from "../info-tip";

const KNOWN_TILE_ID = "kpi:merged";
const KNOWN_WHAT = METRIC_INFO[KNOWN_TILE_ID].what;

const MERGE_RATE_TILE_ID = "kpi:merge-rate";
const MERGE_RATE_LINES = [
  "Share of decided PRs (merged or closed) that merged.",
  "Merged PRs divided by decided PRs (merged + closed). PRs still open are excluded, so they don't drag the rate down.",
  "Merged and closed PRs are read from PR state.",
];
const OPENED_PR_DENOMINATOR = /\bopen(ed|s)\b/i;

const KLOC_TILE_IDS = ["kpi:kloc", "chart:klocTrend"];
const WHOLE_PR_ZEROED = /folding un-enriched PRs in as 0/i;
const SESSION_LOGS_SIZE_THE_PR =
  /line counts from each captured PR harvested from local session/i;

const CAP_COPY = /at most the newest 25,000 merged-PR rows in the range/;
const CAP_TILE_IDS = Object.keys(METRIC_INFO).filter((tileId) =>
  CAP_COPY.test(METRIC_INFO[tileId].how)
);
const CAP_AS_DISTINCT_PRS = /newest 25,000 merged PRs/;
const CAP_POPULATION_CLAIM = /newest 25,000 merged(-PR rows| PRs)/;
const RECORD_SOURCED_CHART_TILE_IDS = [
  "chart:prByRepo",
  "chart:prByState",
  "chart:checkStatus",
  "chart:branchesWithoutPr",
];
const SESSION_SOURCED_CHART_ATTRIBUTE =
  /comes from the session that opened|PR state on each session's proposal|captured from CI events|taken from session metadata/i;

const BRANCH_LIFESPAN_TILE_ID = "chart:branchLifespan";
const BRANCH_SESSION_LIFESPAN =
  /sessions that first touched and last closed the branch/i;
const AUTHORING_SESSION_ONLY = /authoring[- ]session/i;

const CAPPED_PAIR_TILES = [
  { tileId: "chart:toolUsage", retained: "20 most-used tools", ring: false },
  {
    tileId: "chart:toolUsage:donut",
    retained: "20 most-used tools",
    ring: true,
  },
  {
    tileId: "chart:eventsByType",
    retained: "12 most common types",
    ring: true,
  },
  {
    tileId: "chart:eventsByType:bar",
    retained: "12 most common types",
    ring: false,
  },
] as const;
const RING_RESIDUAL_CLAIM = /one Other slice/;

describe("InfoTip", () => {
  it("renders nothing for a tile id with no registered definition", () => {
    const { container } = render(<InfoTip tileId="nope:none" />);
    expect(container.firstChild).toBeNull();
  });

  it("reveals the metric explainer on hover, with no click required", async () => {
    render(<InfoTip tileId={KNOWN_TILE_ID} />);
    const trigger = screen.getByRole("button", { name: "Metric details" });

    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });

    const dialog = await screen.findByRole("dialog", {
      name: "Metric details",
    });
    expect(dialog.textContent).toContain(KNOWN_WHAT);
  });

  it("carries the dashboard grid's drag-cancel class on the trigger", () => {
    render(<InfoTip tileId={KNOWN_TILE_ID} />);
    const trigger = screen.getByRole("button", { name: "Metric details" });
    expect(trigger.className).toContain("insights-widget-control");
  });

  it("dismisses on pointer-out", async () => {
    render(<InfoTip tileId={KNOWN_TILE_ID} />);
    const trigger = screen.getByRole("button", { name: "Metric details" });

    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
    await screen.findByRole("dialog", { name: "Metric details" });

    fireEvent.pointerLeave(trigger, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("renders the decided merge-rate denominator, never the opened-PR one (ISS-5501)", async () => {
    render(<InfoTip tileId={MERGE_RATE_TILE_ID} />);
    const trigger = screen.getByRole("button", { name: "Metric details" });

    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });

    const dialog = await screen.findByRole("dialog", {
      name: "Metric details",
    });
    for (const line of MERGE_RATE_LINES) {
      expect(dialog.textContent).toContain(line);
    }
    expect(dialog.textContent).not.toMatch(OPENED_PR_DENOMINATOR);
  });

  it.each(KLOC_TILE_IDS)(
    "renders the corrected KLOC provenance for %s, under the fixed heading (ISS-5503)",
    async (tileId) => {
      render(<InfoTip tileId={tileId} />);
      const trigger = screen.getByRole("button", { name: "Metric details" });

      fireEvent.pointerEnter(trigger, { pointerType: "mouse" });

      const dialog = await screen.findByRole("dialog", {
        name: "Metric details",
      });
      const text = dialog.textContent ?? "";
      expect(text).toContain("From session logs");
      expect(text).toContain("as GitHub reported them");
      expect(text).not.toContain("GitHub-sourced record");
      expect(text).not.toContain("zeroing only the sides it is missing");
      expect(text).not.toMatch(WHOLE_PR_ZEROED);
      expect(text).not.toMatch(SESSION_LOGS_SIZE_THE_PR);
    }
  );

  it("covers every capped-scan tile (ISS-6849)", () => {
    expect(CAP_TILE_IDS.length).toBeGreaterThan(0);
  });

  it.each(CAP_TILE_IDS)(
    "renders the merged-PR row-scan cap for %s (ISS-6849)",
    async (tileId) => {
      render(<InfoTip tileId={tileId} />);
      const trigger = screen.getByRole("button", { name: "Metric details" });

      fireEvent.pointerEnter(trigger, { pointerType: "mouse" });

      const dialog = await screen.findByRole("dialog", {
        name: "Metric details",
      });
      const text = dialog.textContent ?? "";
      expect(text).toMatch(CAP_COPY);
      expect(text).not.toMatch(CAP_AS_DISTINCT_PRS);
    }
  );

  it("renders the median-size cloud read, under the fixed heading (ISS-11589)", async () => {
    render(<InfoTip tileId={PR_SIZE_TILE_ID} />);
    const trigger = screen.getByRole("button", { name: "Metric details" });

    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });

    const dialog = await screen.findByRole("dialog", {
      name: "Metric details",
    });
    const text = dialog.textContent ?? "";
    expect(text).toContain("From session logs");
    expect(text).toContain(PR_SIZE_CLOUD_READ);
    expect(text).not.toContain(PR_SIZE_DESKTOP_GATE);
    expect(text).not.toMatch(CAP_POPULATION_CLAIM);
  });

  it.each(RECORD_SOURCED_CHART_TILE_IDS)(
    "renders record-sourced provenance for %s, under the fixed heading (ISS-6845)",
    async (tileId) => {
      render(<InfoTip tileId={tileId} />);
      const trigger = screen.getByRole("button", { name: "Metric details" });

      fireEvent.pointerEnter(trigger, { pointerType: "mouse" });

      const dialog = await screen.findByRole("dialog", {
        name: "Metric details",
      });
      const text = dialog.textContent ?? "";
      expect(text).toContain("From session logs");
      expect(text).toContain("own record");
      expect(text).not.toMatch(SESSION_SOURCED_CHART_ATTRIBUTE);
    }
  );

  it("renders the time-to-merge provenance for the lifespan bands, under the fixed heading (ISS-6845)", async () => {
    render(<InfoTip tileId={BRANCH_LIFESPAN_TILE_ID} />);
    const trigger = screen.getByRole("button", { name: "Metric details" });

    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });

    const dialog = await screen.findByRole("dialog", {
      name: "Metric details",
    });
    const text = dialog.textContent ?? "";
    expect(text).toContain("From session logs");
    expect(text).toContain("branch-creation → merge duration");
    expect(text).toContain("day-scale");
    expect(text).not.toContain("otherwise the earliest linked one");
    expect(text).not.toMatch(BRANCH_SESSION_LIFESPAN);
    expect(text).not.toMatch(AUTHORING_SESSION_ONLY);
  });

  it.each(CAPPED_PAIR_TILES)(
    "renders $tileId's own retained population, and the Other slice only on a ring (ISS-9842)",
    async ({ tileId, retained, ring }) => {
      render(<InfoTip tileId={tileId} />);
      const trigger = screen.getByRole("button", { name: "Metric details" });

      fireEvent.pointerEnter(trigger, { pointerType: "mouse" });

      const dialog = await screen.findByRole("dialog", {
        name: "Metric details",
      });
      const text = dialog.textContent ?? "";
      expect(text).toContain(retained);
      if (ring) {
        expect(text).toMatch(RING_RESIDUAL_CLAIM);
      } else {
        expect(text).not.toMatch(RING_RESIDUAL_CLAIM);
      }
    }
  );

  it("never renders the scan cap on the uncapped merged-PR count (ISS-6849)", async () => {
    render(<InfoTip tileId={KNOWN_TILE_ID} />);
    const trigger = screen.getByRole("button", { name: "Metric details" });

    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });

    const dialog = await screen.findByRole("dialog", {
      name: "Metric details",
    });
    expect(dialog.textContent).not.toMatch(CAP_POPULATION_CLAIM);
  });
});

const PR_SIZE_TILE_ID = "kpi:pr-size";
const PR_SIZE_CLOUD_READ = "it reads the merged-PR rows in the range";
const PR_SIZE_DESKTOP_GATE =
  "dropping any PR it only ever saw reviewed or only ever saw mentioned in prose";

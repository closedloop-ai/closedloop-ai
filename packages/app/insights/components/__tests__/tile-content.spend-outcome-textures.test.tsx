import { SpendOutcome } from "@closedloop-ai/loops-api/insights";
import type { CategoryBucket } from "@repo/api/src/types/insights";
import { InsightsSection } from "@repo/api/src/types/insights";
import { donutSliceMarkColor } from "@repo/design-system/components/ui/donut-slice-textures";
import { render } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  SPEND_OUTCOME_COLORS,
  SPEND_OUTCOME_TEXTURE_MARK_COLORS,
} from "../../lib/spend-outcome-palette";

const SLICE_FILL_ATTRIBUTE = "data-fill";
const TEXTURE_URL = /^url\(#donut-texture-.*\)$/;
const TEXTURED_SLICE_COUNT = 3;

vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    PieChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    Pie: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    Cell: ({ fill }: { fill: string }) => (
      <div data-fill={fill} data-testid="slice" />
    ),
    Legend: (_: { content: ReactElement }) => null,
  };
});

const { getTile } = await import("../../lib/tile-catalog");
const { InsightsChartContent } = await import("../tile-content");

const DONUT_TILE_ID = "chart:spendByOutcome:donut";

const SPENT: CategoryBucket[] = [
  { key: SpendOutcome.Clean, label: "Ended clean", value: 45 },
  { key: SpendOutcome.Errored, label: "Ended with error", value: 15 },
  { key: SpendOutcome.Running, label: "Still running", value: 8 },
  { key: SpendOutcome.Unknown, label: "Not recorded", value: 32 },
];

function renderDonutTile() {
  const tile = getTile(DONUT_TILE_ID);
  if (!tile) {
    throw new Error(`Missing tile descriptor: ${DONUT_TILE_ID}`);
  }
  return render(
    <InsightsChartContent
      sections={{
        [InsightsSection.Agents]: {
          kpis: [],
          charts: {
            modelUsageOverTime: { series: [], points: [] },
            modelBreakdown: [],
            spendByOutcome: SPENT,
          },
        },
      }}
      tile={tile}
    />
  );
}

describe("spend-by-outcome ring: the non-colour channel reaches the DOM", () => {
  it("draws a pattern for every textured bucket the catalog assigns", () => {
    const { container } = renderDonutTile();

    expect(container.querySelectorAll("pattern")).toHaveLength(
      TEXTURED_SLICE_COUNT
    );
  });

  it("points the textured slices at those patterns and leaves the flat one flat", () => {
    const { container } = renderDonutTile();

    const fills = [...container.querySelectorAll("[data-testid='slice']")].map(
      (node) => node.getAttribute(SLICE_FILL_ATTRIBUTE) ?? ""
    );
    const textured = fills.filter((fill) => TEXTURE_URL.test(fill));

    expect(textured).toHaveLength(TEXTURED_SLICE_COUNT);
    expect(new Set(textured).size).toBe(textured.length);
    expect(fills[0]).toBe(SPEND_OUTCOME_COLORS[SpendOutcome.Clean]);
  });

  it("draws each bucket's marks in the mark colour the shipped palette resolves", () => {
    const { container } = renderDonutTile();

    const markColors = [...container.querySelectorAll("pattern")].map(
      (pattern) => ({
        id: pattern.getAttribute("id") ?? "",
        mark:
          pattern.querySelector("circle")?.getAttribute("fill") ??
          pattern.querySelector("path")?.getAttribute("stroke") ??
          "",
      })
    );

    expect(markColors).toHaveLength(TEXTURED_SLICE_COUNT);

    for (const entry of markColors) {
      const outcome = Object.values(SpendOutcome).find((candidate) =>
        entry.id.endsWith(candidate)
      );

      expect(outcome, `pattern id ${entry.id} names no bucket`).toBeDefined();
      expect(entry.mark, `${outcome} mark`).toBe(
        donutSliceMarkColor(SPEND_OUTCOME_TEXTURE_MARK_COLORS, outcome ?? "")
      );
    }
  });
});

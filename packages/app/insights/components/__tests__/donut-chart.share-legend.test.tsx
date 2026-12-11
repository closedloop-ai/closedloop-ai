import { DonutSliceTexture } from "@repo/design-system/components/ui/donut-slice-textures";
import { render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { cloneElement, isValidElement } from "react";
import { describe, expect, it, vi } from "vitest";

type Slice = { key: string; label: string; value: number };

const SHARE_SUFFIX = /(\d+)%$/;
const ANY_SHARE = /\d+%/;
const TEXTURE_URL = /^url\(#donut-texture-.*\)$/;
const TEXTURE_URL_PREFIX = "url(#";

const captured = vi.hoisted(() => ({
  data: [] as Slice[],
  stroke: undefined as string | undefined,
  strokeWidth: undefined as number | undefined,
}));

vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    PieChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    Pie: ({
      children,
      data,
      stroke,
      strokeWidth,
    }: {
      children: ReactNode;
      data: Slice[];
      stroke?: string;
      strokeWidth?: number;
    }) => {
      captured.data = data;
      captured.stroke = stroke;
      captured.strokeWidth = strokeWidth;
      return <div>{children}</div>;
    },
    Cell: ({ fill }: { fill: string }) => (
      <div data-fill={fill} data-testid="slice" />
    ),
    Legend: ({ content }: { content: ReactElement }) =>
      isValidElement(content)
        ? cloneElement(content, {
            payload: captured.data.map((slice) => ({
              value: slice.key,
              dataKey: slice.key,
              color: "var(--chart-1)",
              payload: slice,
            })),
          } as Record<string, unknown>)
        : null,
  };
});

const { DonutChart, DONUT_SLICE_SEPARATOR_COLOR, DONUT_SLICE_SEPARATOR_WIDTH } =
  await import("@repo/design-system/components/ui/donut-chart");

const EQUAL_THIRDS: Slice[] = [
  { key: "clean", label: "Ended clean", value: 10 },
  { key: "errored", label: "Ended with error", value: 10 },
  { key: "running", label: "Still running", value: 10 },
];

describe("DonutChart share legend (ISS-4463)", () => {
  it("prints shares that sum to 100 rather than rounding each slice away", () => {
    render(<DonutChart data={EQUAL_THIRDS} showSharePercent />);

    expect(screen.getByText("Ended clean 34%")).toBeInTheDocument();
    expect(screen.getByText("Ended with error 33%")).toBeInTheDocument();
    expect(screen.getByText("Still running 33%")).toBeInTheDocument();

    const printed = EQUAL_THIRDS.map((slice) => {
      const node = screen.getByText(
        (content) =>
          content.startsWith(`${slice.label} `) && SHARE_SUFFIX.test(content)
      );
      return Number(node.textContent?.match(SHARE_SUFFIX)?.[1] ?? 0);
    });
    expect(printed.reduce((sum, share) => sum + share, 0)).toBe(100);
  });

  it("leaves the legend labels bare when the share mode is off", () => {
    render(<DonutChart data={EQUAL_THIRDS} />);

    expect(screen.getByText("Ended clean")).toBeInTheDocument();
    expect(screen.queryByText(ANY_SHARE)).not.toBeInTheDocument();
  });

  it("paints each slice from the semantic map, falling back for unmapped keys", () => {
    render(
      <DonutChart
        colorByKey={{
          clean: "var(--chart-4)",
          errored: "var(--destructive)",
        }}
        data={EQUAL_THIRDS}
      />
    );

    const fills = screen
      .getAllByTestId("slice")
      .map((node) => node.getAttribute("data-fill"));
    expect(fills[0]).toBe("var(--chart-4)");
    expect(fills[1]).toBe("var(--destructive)");
    expect(fills[2]).toBe("var(--chart-3)");
  });

  it("renders the empty state instead of a legend when nothing was spent", () => {
    render(
      <DonutChart
        data={[{ key: "clean", label: "Ended clean", value: 0 }]}
        emptyMessage="No AI spend in this period"
        showSharePercent
      />
    );

    expect(screen.getByText("No AI spend in this period")).toBeInTheDocument();
    expect(screen.queryByTestId("slice")).not.toBeInTheDocument();
  });

  it("separates adjacent slices with a card-coloured stroke", () => {
    render(<DonutChart data={EQUAL_THIRDS} />);

    expect(captured.stroke).toBe(DONUT_SLICE_SEPARATOR_COLOR);
    expect(captured.strokeWidth).toBe(DONUT_SLICE_SEPARATOR_WIDTH);
    expect(captured.strokeWidth).toBeGreaterThan(0);
    expect(captured.stroke).not.toBe("#fff");
  });
});

describe("DonutChart slice textures (ISS-5362)", () => {
  const COLORS = {
    clean: "var(--success)",
    errored: "var(--destructive)",
    running: "var(--info)",
  };
  const TEXTURES = {
    clean: DonutSliceTexture.Solid,
    errored: DonutSliceTexture.Diagonal,
    running: DonutSliceTexture.Dots,
  };

  function swatchFor(label: string) {
    return screen.getByText(label).previousElementSibling;
  }

  it("fills a textured slice from a pattern and a solid slice from its colour", () => {
    render(
      <DonutChart
        colorByKey={COLORS}
        data={EQUAL_THIRDS}
        textureByKey={TEXTURES}
      />
    );

    const fills = screen
      .getAllByTestId("slice")
      .map((node) => node.getAttribute("data-fill"));
    expect(fills[0]).toBe("var(--success)");
    expect(fills[1]).toMatch(TEXTURE_URL);
    expect(fills[2]).toMatch(TEXTURE_URL);
    expect(fills[1]).not.toBe(fills[2]);
  });

  it("emits a pattern definition for each textured slice and none for solid", () => {
    const { container } = render(
      <DonutChart
        colorByKey={COLORS}
        data={EQUAL_THIRDS}
        textureByKey={TEXTURES}
      />
    );

    const patternIds = [...container.querySelectorAll("pattern")].map((node) =>
      node.getAttribute("id")
    );
    expect(patternIds).toHaveLength(2);
    for (const fill of screen
      .getAllByTestId("slice")
      .map((node) => node.getAttribute("data-fill") ?? "")
      .filter((fill) => TEXTURE_URL.test(fill))) {
      expect(patternIds).toContain(fill.slice(TEXTURE_URL_PREFIX.length, -1));
    }
  });

  it("mirrors the texture onto the legend swatch that explains it", () => {
    render(
      <DonutChart
        colorByKey={COLORS}
        data={EQUAL_THIRDS}
        textureByKey={TEXTURES}
      />
    );

    expect(swatchFor("Ended with error")).toHaveStyle({
      backgroundImage: expect.stringContaining("repeating-linear-gradient"),
    });
    expect(swatchFor("Still running")).toHaveStyle({
      backgroundImage: expect.stringContaining("radial-gradient"),
    });
    expect(
      (swatchFor("Ended clean") as HTMLElement).style.backgroundImage
    ).toBe("");
  });

  it("scopes pattern ids per chart so two donuts on a page cannot collide", () => {
    const { container } = render(
      <>
        <DonutChart
          colorByKey={COLORS}
          data={EQUAL_THIRDS}
          textureByKey={TEXTURES}
        />
        <DonutChart
          colorByKey={COLORS}
          data={EQUAL_THIRDS}
          textureByKey={TEXTURES}
        />
      </>
    );

    const patternIds = [...container.querySelectorAll("pattern")].map((node) =>
      node.getAttribute("id")
    );
    expect(patternIds).toHaveLength(4);
    expect(new Set(patternIds).size).toBe(patternIds.length);
  });

  it("leaves every slice solid when no texture map is supplied", () => {
    const { container } = render(
      <DonutChart colorByKey={COLORS} data={EQUAL_THIRDS} />
    );

    expect(container.querySelectorAll("pattern")).toHaveLength(0);
    for (const node of screen.getAllByTestId("slice")) {
      expect(node.getAttribute("data-fill")).not.toMatch(TEXTURE_URL);
    }
  });
});

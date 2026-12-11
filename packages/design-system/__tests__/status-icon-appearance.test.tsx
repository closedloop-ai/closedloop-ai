import {
  STATUS_APPEARANCE_NAMES,
  type StatusAppearance,
  StatusAppearanceIcon,
} from "@closedloop-ai/design-system/components/ui/status-icon-primitives";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

type InkElement =
  | {
      readonly el: "path";
      readonly d: string;
      readonly stroke: string | null;
      readonly fill: string | null;
    }
  | { readonly el: "circle"; readonly r: string; readonly fill: string | null };

type MarkOracle =
  | {
      readonly kind: "ring";
      readonly trackStroke: string;
      readonly trackStrokeWidth: string;
      readonly trackDashArray: string | null;
      readonly arcStroke: string | null;
      readonly arcDashOffset: number | null;
    }
  | {
      readonly kind: "glyph";
      readonly discFill: string;
      readonly ink: readonly InkElement[];
    };

const PROGRESS = "var(--progress)";
const PROGRESS_FOREGROUND = "var(--progress-foreground)";
const MUTED = "var(--muted-foreground)";
const BACKGROUND = "var(--background)";
const LOW_EMPHASIS_TRACK =
  "color-mix(in oklch, var(--muted-foreground) 40%, transparent)";

const STROKED = (d: string): InkElement => ({
  el: "path",
  d,
  stroke: BACKGROUND,
  fill: "none",
});

const MARKS: Record<StatusAppearance, MarkOracle> = {
  "dashed-ring": {
    kind: "ring",
    trackStroke: PROGRESS,
    trackStrokeWidth: "2",
    trackDashArray: "3 3",
    arcStroke: null,
    arcDashOffset: null,
  },
  "blank-ring": {
    kind: "ring",
    trackStroke: PROGRESS,
    trackStrokeWidth: "2",
    trackDashArray: null,
    arcStroke: null,
    arcDashOffset: null,
  },
  "empty-ring": {
    kind: "ring",
    trackStroke: LOW_EMPHASIS_TRACK,
    trackStrokeWidth: "2",
    trackDashArray: null,
    arcStroke: null,
    arcDashOffset: null,
  },
  "quarter-ring": {
    kind: "ring",
    trackStroke: PROGRESS,
    trackStrokeWidth: "2",
    trackDashArray: null,
    arcStroke: PROGRESS_FOREGROUND,
    arcDashOffset: 42.411_500_823_462_205,
  },
  "half-ring": {
    kind: "ring",
    trackStroke: PROGRESS,
    trackStrokeWidth: "2",
    trackDashArray: null,
    arcStroke: PROGRESS_FOREGROUND,
    arcDashOffset: 29.122_563_898_777_383,
  },
  "three-quarter-ring": {
    kind: "ring",
    trackStroke: PROGRESS,
    trackStrokeWidth: "2",
    trackDashArray: null,
    arcStroke: PROGRESS_FOREGROUND,
    arcDashOffset: 14.985_396_957_623_314,
  },
  "full-ring": {
    kind: "ring",
    trackStroke: PROGRESS,
    trackStrokeWidth: "2",
    trackDashArray: null,
    arcStroke: PROGRESS_FOREGROUND,
    arcDashOffset: 0,
  },
  "muted-half-ring": {
    kind: "ring",
    trackStroke: MUTED,
    trackStrokeWidth: "1.5",
    trackDashArray: null,
    arcStroke: MUTED,
    arcDashOffset: 29.122_563_898_777_383,
  },
  "success-check": {
    kind: "glyph",
    discFill: "var(--success)",
    ink: [STROKED("M6.5 10.5L9.5 13.5L14 7.5")],
  },
  "warning-exclamation": {
    kind: "glyph",
    discFill: "var(--warning)",
    ink: [STROKED("M10 5.5V11"), { el: "circle", r: "0.9", fill: BACKGROUND }],
  },
  "foreground-x": {
    kind: "glyph",
    discFill: "var(--foreground)",
    ink: [STROKED("M7 7L13 13M13 7L7 13")],
  },
  "ai-swap": {
    kind: "glyph",
    discFill: "var(--ai)",
    ink: [STROKED("M5 10H15M7.5 7.5L5 10L7.5 12.5M12.5 7.5L15 10L12.5 12.5")],
  },
  "destructive-bolt": {
    kind: "glyph",
    discFill: "var(--destructive)",
    ink: [
      {
        el: "path",
        d: "M11.6 5.2L6.8 10.8H9.4L8.4 14.8L13.2 9.2H10.6Z",
        stroke: null,
        fill: BACKGROUND,
      },
    ],
  },
};

const APPEARANCES = STATUS_APPEARANCE_NAMES;

afterEach(cleanup);

function draw(appearance: StatusAppearance, thinking = false) {
  const { container } = render(
    <StatusAppearanceIcon
      appearance={appearance}
      label={appearance}
      size={16}
      thinking={thinking}
    />
  );
  return container;
}

function markOf(container: HTMLElement): string {
  const svg = container.querySelector("svg");
  if (!svg) {
    throw new Error("expected an svg to render");
  }
  return svg.innerHTML;
}

function childrenOf(container: HTMLElement): Element[] {
  const svg = container.querySelector("svg");
  if (!svg) {
    throw new Error("expected an svg to render");
  }
  return Array.from(svg.children);
}

function circlesOfRadius(container: HTMLElement, radius: string) {
  return Array.from(container.querySelectorAll("circle")).filter(
    (circle) => circle.getAttribute("r") === radius
  );
}

function trackOf(container: HTMLElement) {
  const track = circlesOfRadius(container, "9").find(
    (circle) => !(circle.getAttribute("class") ?? "").includes("transition-all")
  );
  if (!track) {
    throw new Error("expected a track circle");
  }
  return track;
}

function arcOf(container: HTMLElement) {
  return (
    circlesOfRadius(container, "9").find((circle) =>
      (circle.getAttribute("class") ?? "").includes("transition-all")
    ) ?? null
  );
}

function inkOf(container: HTMLElement): InkElement[] {
  return childrenOf(container)
    .slice(1)
    .map((element): InkElement => {
      if (element.tagName.toLowerCase() === "circle") {
        return {
          el: "circle",
          r: element.getAttribute("r") ?? "",
          fill: element.getAttribute("fill"),
        };
      }
      return {
        el: "path",
        d: element.getAttribute("d") ?? "",
        stroke: element.getAttribute("stroke"),
        fill: element.getAttribute("fill"),
      };
    });
}

describe("StatusAppearanceIcon — the vocabulary is complete", () => {
  it("has a recorded mark for every name the registry ships", () => {
    expect(new Set(Object.keys(MARKS))).toEqual(new Set(APPEARANCES));
  });
});

describe("StatusAppearanceIcon — what each name draws", () => {
  it.each(APPEARANCES)("draws %s as its recorded mark", (appearance) => {
    const oracle = MARKS[appearance];
    const container = draw(appearance);

    if (oracle.kind === "glyph") {
      const disc = circlesOfRadius(container, "10");
      expect(disc).toHaveLength(1);
      expect(disc[0].getAttribute("fill")).toBe(oracle.discFill);
      expect(inkOf(container)).toEqual(oracle.ink);
      expect(circlesOfRadius(container, "9")).toHaveLength(0);
      return;
    }

    const track = trackOf(container);
    expect(track.getAttribute("stroke")).toBe(oracle.trackStroke);
    expect(track.getAttribute("stroke-width")).toBe(oracle.trackStrokeWidth);
    expect(track.getAttribute("stroke-dasharray")).toBe(oracle.trackDashArray);

    const arc = arcOf(container);
    expect(arc?.getAttribute("stroke") ?? null).toBe(oracle.arcStroke);
    const offset = arc?.getAttribute("stroke-dashoffset");
    if (oracle.arcDashOffset === null) {
      expect(offset).toBeUndefined();
    } else {
      expect(Number(offset)).toBeCloseTo(oracle.arcDashOffset, 6);
    }
    expect(container.querySelector("path")).toBeNull();
  });

  it("draws a different mark for every name", () => {
    const marks = APPEARANCES.map((appearance) => {
      const mark = markOf(draw(appearance));
      cleanup();
      return mark;
    });

    expect(new Set(marks).size).toBe(APPEARANCES.length);
  });

  it("falls back for prototype-chain appearance names", () => {
    const { container } = render(
      <StatusAppearanceIcon
        appearance={"__proto__" as StatusAppearance}
        label="Unknown"
        size={16}
      />
    );

    const track = trackOf(container);
    expect(track.getAttribute("stroke")).toBe(PROGRESS);
    expect(track.getAttribute("stroke-dasharray")).toBeNull();
  });

  it("names the mark with the caller's own word, not one of its own", () => {
    render(
      <StatusAppearanceIcon appearance="success-check" label="Done" size={16} />
    );
    expect(screen.getByRole("img", { name: "Done" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "success-check" })).toBeNull();
  });

  it("lets a caller override the accessible name it was given", () => {
    render(
      <StatusAppearanceIcon
        appearance="foreground-x"
        aria-label="Closed"
        label="Won't do"
        size={16}
      />
    );
    expect(screen.getByRole("img", { name: "Closed" })).toBeInTheDocument();
  });

  it("lets a caller override the registry defaults through a spread", () => {
    const hostileOverrides = { color: "rgb(1, 2, 3)", percentage: 90 };
    const hostile = {
      appearance: "half-ring" as const,
      label: "In progress",
      size: 16 as const,
      ...hostileOverrides,
    };

    const { container } = render(<StatusAppearanceIcon {...hostile} />);

    expect(arcOf(container)?.getAttribute("stroke")).toBe("rgb(1, 2, 3)");
    expect(
      Number(arcOf(container)?.getAttribute("stroke-dashoffset"))
    ).toBeCloseTo(5.654_866_776_461_628, 6);
  });
});

describe("StatusAppearanceIcon — thinking", () => {
  it("replaces a ring's progress arc with the spinner", () => {
    const spinning = draw("half-ring", true);
    expect(arcOf(spinning)).toBeNull();
    const spinner = circlesOfRadius(spinning, "9").find((circle) =>
      (circle.getAttribute("class") ?? "").includes("animate-spin")
    );
    expect(spinner?.getAttribute("stroke")).toBe("var(--thinking)");
  });

  it("leaves the same ring's arc in place when it is not thinking", () => {
    const still = draw("half-ring");
    expect(arcOf(still)?.getAttribute("stroke")).toBe(PROGRESS_FOREGROUND);
    expect(
      circlesOfRadius(still, "9").some((circle) =>
        (circle.getAttribute("class") ?? "").includes("animate-spin")
      )
    ).toBe(false);
  });

  it("ignores thinking on a glyph appearance, which has no arc to replace", () => {
    const container = draw("success-check", true);
    expect(container.querySelectorAll("circle")).toHaveLength(1);
    expect(markOf(container)).not.toContain("animate-spin");
  });
});

import { describe, expect, it } from "vitest";
import {
  type DotColor,
  getDotButtonLabel,
  getDotColorToken,
  getDotLabel,
  getDotShape,
  getEventMarkerKind,
  getMarkerDotColor,
} from "../activity-dot-rendering";
import type { ActivityMarker } from "../timeline-axis";

describe("getMarkerDotColor — lane assignment", () => {
  it.each(Object.entries(LANE_BY_KIND))(
    "plots a %s marker in the %s lane",
    (kind, lane) => {
      expect(getMarkerDotColor(kind as ActivityMarker["kind"])).toBe(lane);
    }
  );

  it("gives every marker kind a lane — none is silently dropped from the strip", () => {
    const kinds = Object.keys(LANE_BY_KIND) as ActivityMarker["kind"][];
    expect(kinds.map((kind) => getMarkerDotColor(kind))).not.toContain(null);
  });

  it("keeps the three lanes disjoint — a failure never reads as human steering", () => {
    expect(getMarkerDotColor("fail")).not.toBe(getMarkerDotColor("prompt"));
    expect(getMarkerDotColor("fail")).not.toBe(getMarkerDotColor("commit"));
    expect(getMarkerDotColor("commit")).not.toBe(getMarkerDotColor("prompt"));
  });
});

describe("getEventMarkerKind — the inverse direction", () => {
  it.each(DOT_TOKENS)(
    "round-trips the persisted %s token back to its own lane",
    (token) => {
      expect(getMarkerDotColor(getEventMarkerKind(token))).toBe(token);
    }
  );

  it.each([
    ["absent", undefined],
    ["unrecognized", "x"],
    ["empty", ""],
  ])(
    "degrades an %s dot token to a plotted marker rather than dropping it",
    (_case, token) => {
      const kind = getEventMarkerKind(token as string | undefined);
      expect(kind).toBe("prompt");
      expect(getMarkerDotColor(kind)).not.toBeNull();
    }
  );
});

describe("getDotButtonLabel — the accessible name must not promise a jump", () => {
  it.each(DOT_TOKENS)("drops 'Jump to' for a withdrawn %s dot", (color) => {
    const withdrawn = getDotButtonLabel(color, true);
    const jumpable = getDotButtonLabel(color, false);

    expect(withdrawn).toBe(getDotLabel(color));
    expect(withdrawn).not.toMatch(JUMP_PREFIX);
    expect(jumpable).toBe(`Jump to ${getDotLabel(color)}`);
  });
});

describe("getDotColorToken — lanes stay visually distinguishable", () => {
  it("paints each lane with the timeline's own marker token, never a shared one", () => {
    expect(getDotColorToken("g")).toBe("var(--sd3-marker-delivery)");
    expect(getDotColorToken("r")).toBe("var(--sd3-marker-failure)");
    expect(getDotColorToken("b")).toBe("var(--sd3-marker-steering)");
  });

  it("draws every lane in a shape of its own", () => {
    expect(getDotShape("r")).toBe("diamond");
    expect(getDotShape("g")).toBe("circle");
    expect(getDotShape("b")).toBe("square");
  });

  it("never paints two lanes the same colour", () => {
    const tokens = DOT_TOKENS.map((color) => getDotColorToken(color));
    expect(new Set(tokens).size).toBe(DOT_TOKENS.length);
  });

  it("gives each lane a distinct human name, so hue is never the only signal", () => {
    const labels = DOT_TOKENS.map((color) => getDotLabel(color));
    expect(new Set(labels).size).toBe(DOT_TOKENS.length);
    expect(labels.every((label) => label.length > 0)).toBe(true);
  });
});

const LANE_BY_KIND: Record<ActivityMarker["kind"], DotColor> = {
  commit: "g",
  pr: "g",
  fail: "r",
  limit: "r",
  prompt: "b",
  frust: "b",
};

const DOT_TOKENS: readonly DotColor[] = ["b", "g", "r"];

const JUMP_PREFIX = /^Jump to/;

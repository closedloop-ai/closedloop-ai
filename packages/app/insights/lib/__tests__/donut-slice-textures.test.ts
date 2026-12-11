import {
  DONUT_SLICE_TEXTURE_MARK_COLOR,
  DonutSliceTexture,
  diagonalPitchPx,
  donutSliceMarkColor,
  donutSliceTextureBackground,
  donutSliceTextureId,
  isTexturedSlice,
  LEGEND_SWATCH_TILE_PX,
  ownValue,
  TEXTURE_TILE_PX,
} from "@repo/design-system/components/ui/donut-slice-textures";
import { describe, expect, it } from "vitest";

const COLOR = "var(--destructive)";
const DIAGONAL_PITCH_PX = diagonalPitchPx(TEXTURE_TILE_PX);
const DIAGONAL_ANGLE = /repeating-linear-gradient\((?<angle>-?\d+)deg/;
const SAFE_ID_BODY = /^[A-Za-z0-9_]+-[A-Za-z0-9_]+$/;
const TEXTURED = Object.values(DonutSliceTexture).filter((texture) =>
  isTexturedSlice(texture)
);

describe("donut slice texture CSS/SVG parity (ISS-5362)", () => {
  it("tiles every texture on the shared tile size", () => {
    for (const texture of TEXTURED) {
      expect(donutSliceTextureBackground(texture, COLOR)?.backgroundSize).toBe(
        `${TEXTURE_TILE_PX}px ${TEXTURE_TILE_PX}px`
      );
    }
  });

  it("runs the diagonal the same way the SVG path draws it", () => {
    const angle = donutSliceTextureBackground(
      DonutSliceTexture.Diagonal,
      COLOR
    )?.backgroundImage?.match(DIAGONAL_ANGLE)?.groups?.angle;

    expect(Number(angle)).toBeLessThan(0);
  });

  it("spaces the diagonal on the tile's diagonal pitch, not the tile", () => {
    expect(
      donutSliceTextureBackground(DonutSliceTexture.Diagonal, COLOR)
        ?.backgroundImage
    ).toContain(`${DIAGONAL_PITCH_PX}px`);
  });

  it("spaces the crosshatch on the tile itself", () => {
    const image = donutSliceTextureBackground(
      DonutSliceTexture.Crosshatch,
      COLOR
    )?.backgroundImage;

    expect(image).toContain(`${TEXTURE_TILE_PX}px`);
    expect(image).not.toContain(`${DIAGONAL_PITCH_PX}px`);
  });

  it("paints every texture's marks in the surface token", () => {
    for (const texture of TEXTURED) {
      expect(
        donutSliceTextureBackground(texture, COLOR)?.backgroundImage
      ).toContain(DONUT_SLICE_TEXTURE_MARK_COLOR);
    }
  });

  it("returns no background for a solid slice", () => {
    expect(
      donutSliceTextureBackground(DonutSliceTexture.Solid, COLOR)
    ).toBeUndefined();
    expect(donutSliceTextureBackground(undefined, COLOR)).toBeUndefined();
  });

  it("encodes punctuation a url(#…) reference cannot carry", () => {
    const id = donutSliceTextureId(":r7:", "not/recorded");

    expect(id.startsWith("donut-texture-")).toBe(true);
    expect(id.slice("donut-texture-".length)).toMatch(SAFE_ID_BODY);
  });

  it("keeps distinct slice keys on DISTINCT pattern ids", () => {
    const collidingPairs = [
      ["not/recorded", "notrecorded"],
      ["a.b", "ab"],
      ["a_b", "ab"],
      ["a-b", "ab"],
      ["a:b", "a/b"],
    ];

    for (const [left, right] of collidingPairs) {
      expect(donutSliceTextureId("r7", left)).not.toBe(
        donutSliceTextureId("r7", right)
      );
    }
  });

  it("keeps the instance/slice boundary unambiguous", () => {
    expect(donutSliceTextureId("x", "y-z")).not.toBe(
      donutSliceTextureId("x-y", "z")
    );
  });
});

describe("legend swatch tile (ISS-5362)", () => {
  const SWATCH_BOX_PX = 12;
  const MIN_REPEATS = 3;

  it("fits at least three repeats of every texture in the swatch box", () => {
    expect(SWATCH_BOX_PX / LEGEND_SWATCH_TILE_PX).toBeGreaterThanOrEqual(
      MIN_REPEATS
    );
    expect(
      SWATCH_BOX_PX / diagonalPitchPx(LEGEND_SWATCH_TILE_PX)
    ).toBeGreaterThanOrEqual(MIN_REPEATS);
  });

  it("draws the swatch on the swatch tile, not the arc's", () => {
    for (const texture of TEXTURED) {
      expect(
        donutSliceTextureBackground(texture, COLOR, {
          tilePx: LEGEND_SWATCH_TILE_PX,
        })?.backgroundSize
      ).toBe(`${LEGEND_SWATCH_TILE_PX}px ${LEGEND_SWATCH_TILE_PX}px`);
    }
  });

  it("keeps the diagonal's √2 correction at swatch scale too", () => {
    expect(
      donutSliceTextureBackground(DonutSliceTexture.Diagonal, COLOR, {
        tilePx: LEGEND_SWATCH_TILE_PX,
      })?.backgroundImage
    ).toContain(`${diagonalPitchPx(LEGEND_SWATCH_TILE_PX)}px`);
  });
});

describe("texture mark colour (ISS-5362)", () => {
  it("defaults to the surface token", () => {
    expect(donutSliceMarkColor(undefined, "unknown")).toBe(
      DONUT_SLICE_TEXTURE_MARK_COLOR
    );
    expect(donutSliceMarkColor({ other: "var(--x)" }, "unknown")).toBe(
      DONUT_SLICE_TEXTURE_MARK_COLOR
    );
  });

  it("paints a slice's marks in its override when it has one", () => {
    for (const texture of TEXTURED) {
      const image = donutSliceTextureBackground(texture, COLOR, {
        markColor: "var(--muted-foreground)",
      })?.backgroundImage;

      expect(image).toContain("var(--muted-foreground)");
      expect(image).not.toContain(DONUT_SLICE_TEXTURE_MARK_COLOR);
    }
  });

  it("never resolves an inherited property as a mark colour", () => {
    expect(donutSliceMarkColor({}, "constructor")).toBe(
      DONUT_SLICE_TEXTURE_MARK_COLOR
    );
    expect(donutSliceMarkColor({}, "toString")).toBe(
      DONUT_SLICE_TEXTURE_MARK_COLOR
    );
  });

  it("reads only own properties out of caller-keyed maps", () => {
    expect(ownValue({}, "constructor")).toBeUndefined();
    expect(ownValue(undefined, "clean")).toBeUndefined();
    expect(ownValue({ clean: "var(--chart-4)" }, "clean")).toBe(
      "var(--chart-4)"
    );
  });
});

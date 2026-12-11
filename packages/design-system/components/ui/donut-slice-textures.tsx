
import * as React from "react";

export const DonutSliceTexture = {
  Solid: "solid",
  Diagonal: "diagonal",
  Dots: "dots",
  Crosshatch: "crosshatch",
} as const;

export type DonutSliceTexture =
  (typeof DonutSliceTexture)[keyof typeof DonutSliceTexture];

export const TEXTURE_TILE_PX = 6;

export const LEGEND_SWATCH_TILE_PX = 4;

const TEXTURE_STROKE_PX = 0.75;

const TEXTURE_DOT_RADIUS_RATIO = 0.2;

export const DONUT_SLICE_TEXTURE_MARK_COLOR = "var(--card)";

export function isTexturedSlice(texture: DonutSliceTexture | undefined) {
  return texture !== undefined && texture !== DonutSliceTexture.Solid;
}

export function donutSliceTextureId(instanceId: string, sliceKey: string) {
  return `donut-texture-${safeIdPart(instanceId)}-${safeIdPart(sliceKey)}`;
}

export function DonutSliceTextureDefs({
  instanceId,
  textureByKey,
  colorByKey,
  markColorByKey,
}: {
  instanceId: string;
  textureByKey: Readonly<Record<string, DonutSliceTexture>>;
  colorByKey: Readonly<Record<string, string>>;
  markColorByKey?: Readonly<Record<string, string>>;
}) {
  const textured = Object.entries(textureByKey).filter(([, texture]) =>
    isTexturedSlice(texture)
  );
  if (textured.length === 0) {
    return null;
  }
  return (
    <defs>
      {textured.map(([sliceKey, texture]) => (
        <pattern
          height={TEXTURE_TILE_PX}
          id={donutSliceTextureId(instanceId, sliceKey)}
          key={sliceKey}
          patternUnits="userSpaceOnUse"
          width={TEXTURE_TILE_PX}
        >
          <rect
            fill={ownValue(colorByKey, sliceKey)}
            height={TEXTURE_TILE_PX}
            width={TEXTURE_TILE_PX}
            x={0}
            y={0}
          />
          {textureMarks(
            texture,
            TEXTURE_TILE_PX,
            donutSliceMarkColor(markColorByKey, sliceKey)
          )}
        </pattern>
      ))}
    </defs>
  );
}

export function donutSliceTextureBackground(
  texture: DonutSliceTexture | undefined,
  color: string,
  options?: { tilePx?: number; markColor?: string }
): React.CSSProperties | undefined {
  if (!isTexturedSlice(texture)) {
    return undefined;
  }
  const tilePx = options?.tilePx ?? TEXTURE_TILE_PX;
  const mark = options?.markColor ?? DONUT_SLICE_TEXTURE_MARK_COLOR;
  const tile = `${tilePx}px ${tilePx}px`;
  if (texture === DonutSliceTexture.Diagonal) {
    return {
      backgroundImage: diagonalGradient(-45, color, tilePx, mark),
      backgroundSize: tile,
    };
  }
  if (texture === DonutSliceTexture.Crosshatch) {
    return {
      backgroundImage: [
        orthogonalGradient(0, "transparent", tilePx, mark),
        orthogonalGradient(90, color, tilePx, mark),
      ].join(", "),
      backgroundSize: tile,
    };
  }
  const radius = dotRadiusPx(tilePx);
  return {
    backgroundImage: `radial-gradient(${mark} ${radius}px, ${color} ${radius}px)`,
    backgroundSize: tile,
  };
}

export function donutSliceMarkColor(
  markColorByKey: Readonly<Record<string, string>> | undefined,
  sliceKey: string
) {
  return ownValue(markColorByKey, sliceKey) ?? DONUT_SLICE_TEXTURE_MARK_COLOR;
}

export function ownValue<T>(
  map: Readonly<Record<string, T>> | undefined,
  key: string
): T | undefined {
  if (map === undefined || !Object.hasOwn(map, key)) {
    return undefined;
  }
  return map[key];
}

function textureMarks(
  texture: DonutSliceTexture,
  tilePx: number,
  mark: string
): React.ReactNode {
  if (texture === DonutSliceTexture.Diagonal) {
    return (
      <path
        d={`M-1,1 l2,-2 M0,${tilePx} l${tilePx},-${tilePx} M${tilePx - 1},${tilePx + 1} l2,-2`}
        stroke={mark}
        strokeWidth={TEXTURE_STROKE_PX}
      />
    );
  }
  if (texture === DonutSliceTexture.Crosshatch) {
    return (
      <path
        d={`M0,0 V${tilePx} M0,0 H${tilePx}`}
        stroke={mark}
        strokeWidth={TEXTURE_STROKE_PX}
      />
    );
  }
  return (
    <circle
      cx={tilePx / 2}
      cy={tilePx / 2}
      fill={mark}
      r={dotRadiusPx(tilePx)}
    />
  );
}

const UNSAFE_ID_CHARS = /[^A-Za-z0-9]/g;

function safeIdPart(value: string) {
  return value.replace(
    UNSAFE_ID_CHARS,
    (char) => `_${char.charCodeAt(0).toString(16)}_`
  );
}

function dotRadiusPx(tilePx: number) {
  return tilePx * TEXTURE_DOT_RADIUS_RATIO;
}

export function diagonalPitchPx(tilePx: number) {
  return tilePx / Math.SQRT2;
}

function diagonalGradient(
  angleDeg: number,
  color: string,
  tilePx: number,
  mark: string
) {
  const pitch = diagonalPitchPx(tilePx);
  const ink = pitch - TEXTURE_STROKE_PX;
  return `repeating-linear-gradient(${angleDeg}deg, ${color} 0 ${ink}px, ${mark} ${ink}px ${pitch}px)`;
}

function orthogonalGradient(
  angleDeg: number,
  color: string,
  tilePx: number,
  mark: string
) {
  const ink = tilePx - TEXTURE_STROKE_PX;
  return `repeating-linear-gradient(${angleDeg}deg, ${color} 0 ${ink}px, ${mark} ${ink}px ${tilePx}px)`;
}

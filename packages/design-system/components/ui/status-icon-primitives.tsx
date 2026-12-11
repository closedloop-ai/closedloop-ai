"use client";

import * as React from "react";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import {
  CENTER,
  CIRCUMFERENCE,
  EMPTY_RING_TRACK_COLOR as SHARED_EMPTY_RING_TRACK_COLOR,
  FilledBoltCircle,
  FilledCheckCircle,
  FilledExclamationCircle,
  FilledSwapCircle,
  FilledXCircle,
  INNER_CIRCUMFERENCE,
  INNER_PATH_RADIUS,
  INNER_STROKE_WIDTH,
  NO_MEASURE_DASH_COLOR,
  NO_MEASURE_DASH_HALF_LENGTH,
  RADIUS,
  STROKE_WIDTH,
} from "./internal/status-icon-shared";

export { EMPTY_RING_TRACK_COLOR } from "./internal/status-icon-shared";


export type StatusGlyph = "check" | "x" | "swap" | "exclamation" | "bolt";

const STATUS_GLYPHS: Record<StatusGlyph, (fill: string) => React.ReactNode> = {
  check: (fill) => <FilledCheckCircle fill={fill} />,
  x: (fill) => <FilledXCircle fill={fill} />,
  swap: (fill) => <FilledSwapCircle fill={fill} />,
  exclamation: (fill) => <FilledExclamationCircle fill={fill} />,
  bolt: (fill) => <FilledBoltCircle fill={fill} />,
};

interface StatusRingProps
  extends Omit<React.SVGAttributes<SVGSVGElement>, "color"> {
  percentage: number;
  color: string;
  label: string;
  dashed?: boolean;
  thinking?: boolean;
  size?: 16 | 20;
  trackColor?: string;
  ringStrokeWidth?: number;
}

export function StatusRing({
  percentage,
  color,
  label,
  dashed = false,
  thinking = false,
  size = 16,
  trackColor,
  ringStrokeWidth,
  className,
  ...props
}: StatusRingProps) {
  const sw = ringStrokeWidth ?? STROKE_WIDTH;
  const outerOffset = CIRCUMFERENCE * (1 - percentage / 100);
  const innerOffset = INNER_CIRCUMFERENCE * (1 - percentage / 100);
  const spinnerDash = CIRCUMFERENCE * 0.25;
  const spinnerGap = CIRCUMFERENCE - spinnerDash;
  const hasArc = percentage > 0;

  return (
    <svg
      aria-label={label}
      className={cn("shrink-0", className)}
      data-slot="status-icon"
      fill="none"
      height={size}
      role="img"
      viewBox="0 0 20 20"
      width={size}
      {...props}
    >
      <circle
        cx={CENTER}
        cy={CENTER}
        fill="none"
        r={RADIUS}
        stroke={trackColor ?? "var(--progress)"}
        strokeDasharray={dashed ? "3 3" : undefined}
        strokeWidth={sw}
      />
      {!thinking && hasArc && (
        <circle
          className="transition-all duration-300 ease-in-out"
          cx={CENTER}
          cy={CENTER}
          fill="none"
          r={RADIUS}
          stroke={color}
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={outerOffset}
          strokeLinecap="round"
          strokeWidth={sw}
          transform={`rotate(-90 ${CENTER} ${CENTER})`}
        />
      )}
      {thinking && (
        <circle
          className="origin-center animate-spin"
          cx={CENTER}
          cy={CENTER}
          fill="none"
          r={RADIUS}
          stroke="var(--thinking)"
          strokeDasharray={`${spinnerDash} ${spinnerGap}`}
          strokeLinecap="round"
          strokeWidth={sw}
        />
      )}
      {hasArc && (
        <circle
          className="transition-all duration-300 ease-in-out"
          cx={CENTER}
          cy={CENTER}
          fill="none"
          r={INNER_PATH_RADIUS}
          stroke={color}
          strokeDasharray={INNER_CIRCUMFERENCE}
          strokeDashoffset={innerOffset}
          strokeWidth={INNER_STROKE_WIDTH}
          transform={`rotate(-90 ${CENTER} ${CENTER})`}
        />
      )}
    </svg>
  );
}

interface FilledStatusCircleProps extends React.SVGAttributes<SVGSVGElement> {
  glyph: StatusGlyph;
  fill: string;
  label: string;
  size?: 16 | 20;
}

export function FilledStatusCircle({
  glyph,
  fill,
  label,
  size = 16,
  className,
  ...props
}: FilledStatusCircleProps) {
  return (
    <svg
      aria-label={label}
      className={cn("shrink-0", className)}
      data-slot="status-icon"
      fill="none"
      height={size}
      role="img"
      viewBox="0 0 20 20"
      width={size}
      {...props}
    >
      {STATUS_GLYPHS[glyph](fill)}
    </svg>
  );
}

interface StatusDashProps
  extends Omit<React.SVGAttributes<SVGSVGElement>, "color"> {
  label: string;
  size?: 16 | 20;
  color?: string;
}

export function StatusDash({
  label,
  size = 16,
  color = NO_MEASURE_DASH_COLOR,
  className,
  ...props
}: StatusDashProps) {
  return (
    <svg
      aria-label={label}
      className={cn("shrink-0", className)}
      data-slot="status-icon"
      fill="none"
      height={size}
      role="img"
      viewBox="0 0 20 20"
      width={size}
      {...props}
    >
      <line
        stroke={color}
        strokeLinecap="round"
        strokeWidth={STROKE_WIDTH}
        x1={CENTER - NO_MEASURE_DASH_HALF_LENGTH}
        x2={CENTER + NO_MEASURE_DASH_HALF_LENGTH}
        y1={CENTER}
        y2={CENTER}
      />
    </svg>
  );
}

type StatusIconTreatment =
  | {
      readonly kind: "glyph";
      readonly glyph: StatusGlyph;
      readonly fill: string;
    }
  | {
      readonly kind: "ring";
      readonly color: string;
      readonly percentage: number;
      readonly dashed?: boolean;
      readonly trackColor?: string;
      readonly ringStrokeWidth?: number;
    };

export const PROGRESS_RING_COLOR = "var(--progress-foreground)";

export type StatusAppearance =
  | "dashed-ring"
  | "blank-ring"
  | "empty-ring"
  | "quarter-ring"
  | "half-ring"
  | "three-quarter-ring"
  | "full-ring"
  | "muted-half-ring"
  | "success-check"
  | "warning-exclamation"
  | "foreground-x"
  | "ai-swap"
  | "destructive-bolt";

const STATUS_APPEARANCES: Record<StatusAppearance, StatusIconTreatment> = {
  "dashed-ring": {
    kind: "ring",
    color: PROGRESS_RING_COLOR,
    percentage: 0,
    dashed: true,
  },
  "blank-ring": { kind: "ring", color: PROGRESS_RING_COLOR, percentage: 0 },
  "empty-ring": {
    kind: "ring",
    color: PROGRESS_RING_COLOR,
    percentage: 0,
    trackColor: SHARED_EMPTY_RING_TRACK_COLOR,
  },
  "quarter-ring": {
    kind: "ring",
    color: PROGRESS_RING_COLOR,
    percentage: 25,
  },
  "half-ring": { kind: "ring", color: PROGRESS_RING_COLOR, percentage: 48.5 },
  "three-quarter-ring": {
    kind: "ring",
    color: PROGRESS_RING_COLOR,
    percentage: 73.5,
  },
  "full-ring": { kind: "ring", color: PROGRESS_RING_COLOR, percentage: 100 },
  "muted-half-ring": {
    kind: "ring",
    color: "var(--muted-foreground)",
    percentage: 48.5,
    ringStrokeWidth: 1.5,
    trackColor: "var(--muted-foreground)",
  },
  "success-check": { kind: "glyph", glyph: "check", fill: "var(--success)" },
  "warning-exclamation": {
    kind: "glyph",
    glyph: "exclamation",
    fill: "var(--warning)",
  },
  "foreground-x": { kind: "glyph", glyph: "x", fill: "var(--foreground)" },
  "ai-swap": { kind: "glyph", glyph: "swap", fill: "var(--ai)" },
  "destructive-bolt": {
    kind: "glyph",
    glyph: "bolt",
    fill: "var(--destructive)",
  },
};

export const STATUS_APPEARANCE_NAMES = Object.keys(
  STATUS_APPEARANCES
) as readonly StatusAppearance[];

interface StatusAppearanceIconProps
  extends Omit<React.SVGAttributes<SVGSVGElement>, "color" | "fill"> {
  appearance: StatusAppearance;
  label: string;
  size?: 16 | 20;
  thinking?: boolean;
}

export function StatusAppearanceIcon({
  appearance,
  label,
  size = 16,
  thinking = false,
  ...props
}: StatusAppearanceIconProps) {
  const treatment = hasStatusAppearance(appearance)
    ? STATUS_APPEARANCES[appearance]
    : STATUS_APPEARANCES["blank-ring"];

  if (treatment.kind === "glyph") {
    return (
      <FilledStatusCircle
        fill={treatment.fill}
        glyph={treatment.glyph}
        label={label}
        size={size}
        {...props}
      />
    );
  }

  return (
    <StatusRing
      color={treatment.color}
      dashed={treatment.dashed}
      label={label}
      percentage={treatment.percentage}
      ringStrokeWidth={treatment.ringStrokeWidth}
      size={size}
      thinking={thinking}
      trackColor={treatment.trackColor}
      {...props}
    />
  );
}

function hasStatusAppearance(
  appearance: StatusAppearance
): appearance is StatusAppearance {
  return Object.hasOwn(STATUS_APPEARANCES, appearance);
}

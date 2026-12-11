import {
  getTimelineMarkerSemanticLabel,
  TimelineMarkerSemantic,
  type TimelineMarkerSemantic as TimelineMarkerSemanticType,
} from "@repo/app/shared/lib/timeline-marker-semantics";
import type { ActivityMarker } from "./timeline-axis";

export type DotColor = "b" | "g" | "r";

export function getMarkerDotColor(
  kind: ActivityMarker["kind"]
): DotColor | null {
  if (kind === "commit" || kind === "pr") {
    return "g";
  }
  if (kind === "fail" || kind === "limit") {
    return "r";
  }
  if (kind === "prompt" || kind === "frust") {
    return "b";
  }
  return null;
}

export function getDotColorToken(color: DotColor): string {
  if (color === "g") {
    return "var(--sd3-marker-delivery)";
  }
  if (color === "r") {
    return "var(--sd3-marker-failure)";
  }
  return "var(--sd3-marker-steering)";
}

export type DotShape = "circle" | "diamond" | "square";

export function getDotShape(color: DotColor): DotShape {
  if (color === "g") {
    return "circle";
  }
  if (color === "r") {
    return "diamond";
  }
  return "square";
}

export function getDotShapeClassName(color: DotColor): string {
  return `sd3-shape-${getDotShape(color)}`;
}

export function getDotButtonLabel(color: DotColor, withdrawn: boolean): string {
  if (withdrawn) {
    return getDotLabel(color);
  }
  return `Jump to ${getDotLabel(color)}`;
}

export function getDotLabel(color: DotColor): string {
  return getTimelineMarkerSemanticLabel(getDotSemantic(color));
}

export function getEventMarkerKind(
  dot: string | undefined
): ActivityMarker["kind"] {
  if (dot === "g") {
    return "commit";
  }
  if (dot === "r") {
    return "fail";
  }
  return "prompt";
}

export function getDotSemantic(color: DotColor): TimelineMarkerSemanticType {
  if (color === "g") {
    return TimelineMarkerSemantic.Delivery;
  }
  if (color === "r") {
    return TimelineMarkerSemantic.FailureLimit;
  }
  return TimelineMarkerSemantic.HumanSteering;
}

export function getDotJumpRow(
  events: readonly Omit<ActivityMarker, "x">[]
): number | null {
  return events[0]?.tl ?? null;
}

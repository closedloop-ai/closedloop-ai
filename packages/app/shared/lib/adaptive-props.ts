import type { FeedRailMode } from "@repo/design-system/components/ui/feed-rail";
import type {
  GridTableColumn,
  GridTableMode,
} from "@repo/design-system/components/ui/grid-table";
import type { ReactNode } from "react";

export const AdaptiveDensity = {
  Compact: "compact",
  Cozy: "cozy",
  Comfortable: "comfortable",
} as const;

export type AdaptiveDensity =
  (typeof AdaptiveDensity)[keyof typeof AdaptiveDensity];

export type AdaptiveCardRender<T> = (
  item: T,
  columns: readonly GridTableColumn[]
) => ReactNode;

export type AdaptiveProps<T> = {
  mode?: GridTableMode;
  density?: AdaptiveDensity;
  wrapBelow?: number;
  alwaysShowActions?: boolean;
  cardRender?: AdaptiveCardRender<T>;
};

export type AdaptiveFeedRailProps = {
  mode?: FeedRailMode;
  density?: AdaptiveDensity;
  alwaysShowActions?: boolean;
};

export function resolveAlwaysShowActions(
  alwaysShowActions: boolean | undefined
): boolean {
  return alwaysShowActions ?? false;
}

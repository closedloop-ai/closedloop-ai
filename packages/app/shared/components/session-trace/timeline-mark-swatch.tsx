import { cn } from "@repo/design-system/lib/utils";
import {
  type DotColor,
  getDotColorToken,
  getDotShape,
  getDotShapeClassName,
} from "./activity-dot-rendering";

export function SessionTimelineMarkSwatch({
  className,
  color,
}: Readonly<{ className?: string; color: DotColor }>) {
  return (
    <span
      aria-hidden
      className={cn(className, getDotShapeClassName(color))}
      data-shape={getDotShape(color)}
      style={{ color: getDotColorToken(color) }}
    />
  );
}
